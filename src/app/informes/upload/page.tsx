'use client';

import React from 'react';
import AppSidebarShell from '@/components/AppSidebarShell';
import UploadedReportsView from '@/components/UploadedReportsView';

export default function InformesUploadPage() {
  return (
    <AppSidebarShell activeNav="upload" lastUpdatedLabel="Carga Excel Local">
      <UploadedReportsView />
    </AppSidebarShell>
  );
}
