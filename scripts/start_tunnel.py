import subprocess
import re
import sys
import os
import time
import shutil
import threading
import urllib.request
import urllib.error

# Evitar UnicodeEncodeError en consolas Windows (cp1252) con caracteres del QR de localhost.run
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

def start_healthcheck_watchdog(process, get_url_fn, interval_sec=45):
    """
    Monitorea activamente la URL pública del túnel cada interval_sec segundos.
    Si localhost.run devuelve 'This tunnel isn't connected' (HTTP 502/503/504) o falla 2 veces seguidas,
    mata el proceso ssh zombie para que start_tunnel reconecte automáticamente y registre nueva URL en Sheets.
    """
    stop_event = threading.Event()

    def _watch():
        consecutive_failures = 0
        # Dar 20s de gracia al arranque inicial
        if stop_event.wait(20):
            return
        while not stop_event.is_set() and process.poll() is None:
            url = get_url_fn()
            if url:
                try:
                    req = urllib.request.Request(
                        f"{url}/api/reports/snapshots",
                        headers={"User-Agent": "QRBoletos-Tunnel-Watchdog/1.0"}
                    )
                    with urllib.request.urlopen(req, timeout=12) as resp:
                        body_preview = resp.read(256).decode("utf-8", errors="ignore").lower()
                        if resp.status == 200 and "tunnel isn't connected" not in body_preview:
                            consecutive_failures = 0
                        else:
                            consecutive_failures += 1
                            print(f"\n[WATCHDOG] Respuesta anómala del túnel (HTTP {resp.status}). Fallo #{consecutive_failures}")
                except urllib.error.HTTPError as he:
                    body_preview = ""
                    try:
                        body_preview = he.read(256).decode("utf-8", errors="ignore").lower()
                    except Exception:
                        pass
                    if he.code in (502, 503, 504) or "tunnel isn't connected" in body_preview:
                        consecutive_failures += 1
                        print(f"\n[WATCHDOG] Túnel desconectado (HTTP {he.code}). Fallo #{consecutive_failures}")
                    else:
                        # Otros códigos HTTP del propio Next.js indican que el túnel SÍ responde
                        consecutive_failures = 0
                except Exception as e:
                    consecutive_failures += 1
                    print(f"\n[WATCHDOG] Error verificando túnel: {e}. Fallo #{consecutive_failures}")

                if consecutive_failures >= 2:
                    print("\n[WATCHDOG] ⚠️ Túnel zombie detectado ('This tunnel isn't connected'). Reiniciando SSH automáticamente...")
                    try:
                        process.terminate()
                        time.sleep(2)
                        if process.poll() is None:
                            process.kill()
                    except Exception:
                        pass
                    return
            if stop_event.wait(interval_sec):
                return

    t = threading.Thread(target=_watch, daemon=True)
    t.start()
    return stop_event

def register_url_in_sheets_async(tunnel_url, port):
    """Guarda la URL pública en scratch/current_tunnel_url.txt y la registra en Google Sheets."""
    os.makedirs("scratch", exist_ok=True)
    with open("scratch/current_tunnel_url.txt", "w", encoding="utf-8") as f:
        f.write(tunnel_url)
    print("\n" + "#" * 65)
    print(f" >> ¡TÚNEL ACTIVO Y LISTO! <<")
    print(f" URL Pública HTTPS: {tunnel_url}")
    print(f" Auto-registrando en Google Sheets para Vercel...")
    print("#" * 65 + "\n", flush=True)

    def _register_async(url_to_save, srv_port):
        try:
            reg_script = os.path.join(os.path.dirname(__file__), "register_tunnel.js")
            res = subprocess.run(
                ["node", reg_script, url_to_save, str(srv_port)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=150
            )
            if res.returncode == 0:
                print(f" >> [OK] {(res.stdout or '').strip() or 'URL guardada en Google Sheets.'}", flush=True)
            else:
                print(f" >> [AVISO] Registro en Sheets: {(res.stderr or res.stdout or '').strip()}", flush=True)
        except Exception as e:
            print(f" >> [AVISO] Error ejecutando registro: {e}", flush=True)

    threading.Thread(target=_register_async, args=(tunnel_url, port), daemon=True).start()


def find_cloudflared_executable():
    for candidate in ("cloudflared.cmd", "cloudflared.exe", "cloudflared"):
        found = shutil.which(candidate)
        if found:
            return found
    appdata = os.environ.get("APPDATA", "")
    if appdata:
        npm_cmd = os.path.join(appdata, "npm", "cloudflared.cmd")
        if os.path.exists(npm_cmd):
            return npm_cmd
    return None


def run_cloudflare_tunnel(port=3001, cf_exe="cloudflared"):
    print("=" * 65)
    print(f"   INICIANDO TÚNEL CLOUDFLARE (HTTPS ESTABLE) PARA PUERTO {port}")
    print("=" * 65)
    print(f"Ejecutando {cf_exe} tunnel --url http://localhost:{port} ...")

    cmd = [cf_exe, "tunnel", "--url", f"http://localhost:{port}", "--no-autoupdate"]
    process = subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1
    )

    tunnel_url_holder = {"url": None}
    url_regex = re.compile(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com")
    stop_watchdog = start_healthcheck_watchdog(process, lambda: tunnel_url_holder["url"])

    try:
        for line in iter(process.stdout.readline, ''):
            try:
                sys.stdout.write(line)
                sys.stdout.flush()
            except Exception:
                pass

            match = url_regex.search(line)
            if match and match.group(0) != tunnel_url_holder["url"]:
                tunnel_url = match.group(0)
                tunnel_url_holder["url"] = tunnel_url
                register_url_in_sheets_async(tunnel_url, port)
    finally:
        stop_watchdog.set()
        try:
            process.stdout.close()
        except Exception:
            pass
    return process.wait()


def run_ssh_tunnel(port=3001):
    print("=" * 65)
    print(f"   INICIANDO TÚNEL SEGURO HTTPS (localhost.run) PARA PUERTO {port}")
    print("=" * 65)
    print("Conectando con el servidor de túnel (localhost.run)...")
    
    cmd = [
        "ssh",
        "-T",
        "-o", "StrictHostKeyChecking=no",
        "-o", "UserKnownHostsFile=/dev/null",
        "-o", "ExitOnForwardFailure=yes",
        "-o", "ServerAliveInterval=15",
        "-o", "ServerAliveCountMax=3",
        "-R", f"80:localhost:{port}",
        "nokey@localhost.run"
    ]
    
    process = subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1
    )
    
    tunnel_url_holder = {"url": None}
    url_regex = re.compile(r"https://[a-zA-Z0-9.-]+\.lhr\.life")
    stop_watchdog = start_healthcheck_watchdog(process, lambda: tunnel_url_holder["url"])
    
    try:
        for line in iter(process.stdout.readline, ''):
            try:
                sys.stdout.write(line)
                sys.stdout.flush()
            except Exception:
                pass
            
            match = url_regex.search(line)
            if match and match.group(0) != tunnel_url_holder["url"]:
                tunnel_url = match.group(0)
                tunnel_url_holder["url"] = tunnel_url
                register_url_in_sheets_async(tunnel_url, port)
    finally:
        stop_watchdog.set()
        try:
            process.stdout.close()
        except Exception:
            pass
    return process.wait()

def start_tunnel(port=3001):
    cf_exe = find_cloudflared_executable()
    while True:
        try:
            if cf_exe:
                run_cloudflare_tunnel(port, cf_exe)
            else:
                run_ssh_tunnel(port)
        except KeyboardInterrupt:
            print("\n[INFO] Túnel detenido por el usuario.")
            break
        except Exception as e:
            print(f"\n[ERROR] Error en el túnel: {e}")
        print("[REINTENTO] Reconectando túnel en 5 segundos...")
        time.sleep(5)

if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 3001
    start_tunnel(port)
