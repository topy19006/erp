import { useTranslation } from 'react-i18next'
import { EmptyState, StatusBadge } from '@renderer/components/ui/Feedback'
import { PageHeader } from '@renderer/components/ui/PageHeader'

export function PlaceholderPage({ titleKey }: { titleKey: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-space-md">
      <PageHeader
        title={t(titleKey)}
        actions={<StatusBadge tone="info">{t('placeholder.badge')}</StatusBadge>}
      />
      <EmptyState title={t(titleKey)} description={t('placeholder.desc')} />
    </div>
  )
}
