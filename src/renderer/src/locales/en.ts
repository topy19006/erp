/**
 * English UI strings.
 *
 * Coverage today: shared chrome (common, shell, nav groups), the settings screen and
 * the error-message catalogue. Screens whose strings are not extracted yet fall back
 * to Arabic through i18next's fallbackLng, so a missing key never renders a raw key.
 * Remaining extraction work is tracked in docs/i18n-todo.md.
 */
export const en = {
  common: {
    search: 'Search...',
    rows: 'rows',
    noData: 'Nothing to display',
    prev: 'Previous',
    next: 'Next',
    confirm: 'Confirm',
    cancel: 'Cancel',
    save: 'Save',
    delete: 'Delete',
    add: 'Add',
    edit: 'Edit',
    logout: 'Sign out',
    loadError: 'Something went wrong while loading the data',
    columns: 'Columns',
    toggleColumns: 'Show / hide columns',
    virtualizedCount: 'Fast virtual view ({{count}} rows)',
    rowsPerPage: 'Rows per page',
    selectAll: 'Select all',
    selectRow: 'Select row',
    close: 'Close',
    retry: 'Try again',
    loadErrorTitle: 'Could not load the data',
    selectPlaceholder: '— Select —'
  },
  errors: {
    network: 'Could not reach the service. Make sure the app is running and try again.',
    permission: 'You do not have permission to do this.',
    notFound: 'That item no longer exists. It may have been deleted or changed.',
    duplicate: 'This item already exists. Change the name or code and try again.',
    locked: 'The database is busy with another operation. Wait a moment and try again.',
    range: 'The value is outside the allowed range. Check the highlighted fields.',
    validation: 'Some fields are missing or invalid. Check the highlighted fields.',
    unexpected: 'Something unexpected went wrong. Try again, and contact support if it repeats.'
  },
  navGroups: {
    production: 'Production',
    inventoryFinance: 'Inventory & finance',
    hr: 'Human resources',
    system: 'System'
  },
  shell: {
    toggleSidebar: 'Collapse / expand the menu (Ctrl+B)',
    searchPlaceholder: 'Search or jump to a screen...',
    notifications: 'Notifications',
    noNotifications: 'No urgent alerts right now — everything is fine.',
    alertOverdueOrder: 'Overdue order',
    alertLowStock: 'Low stock',
    alertUnpaidInvoice: 'Unpaid invoice',
    shortcutsTitle: 'Keyboard shortcuts (?)',
    densityComfortable: 'Comfortable density',
    densityCompact: 'Compact density',
    densityComfortableLabel: 'Comfortable',
    densityCompactLabel: 'Compact',
    themeDark: 'Dark mode (Ctrl+D)',
    themeSystem: 'Follow the system (Ctrl+D)',
    themeLight: 'Light mode (Ctrl+D)',
    skipToContent: 'Skip to main content',
    mainNavigation: 'Main navigation',
    breadcrumb: 'Breadcrumb'
  },
  settings: {
    title: 'System settings & backup',
    subtitle: 'Edit operating, waste and tax parameters, and manage offline backups',
    key: 'Parameter',
    value: 'Value',
    unit: 'Unit',
    range: 'Bounds (min - max)',
    exampleTag: 'Example default',
    savedOk: 'Setting saved',
    backupSectionTitle: 'Backup and restore (SQLite online backup)',
    backupFolderLabel: 'Backup folder (an external USB drive works)',
    pickFolderBtn: 'Choose folder',
    backupNowBtn: 'Back up now',
    backupCreatedOk: 'Backup created and integrity-checked',
    restoreBtn: 'Restore',
    confirmRestoreTitle: 'Confirm database restore',
    confirmRestoreMsg:
      'A safety copy is taken first, then the database is restored and the app restarts. Continue?',
    integrityOk: 'Healthy',
    integrityFail: 'Corrupt',
    trigger: 'Type',
    size: 'Size',
    date: 'Date',
    integrity: 'Integrity'
  }
}
