import { Select } from '@/components/arc/select/select'
import { useCopy } from './desk'

export function Language({
  value,
  onChange,
  disabled,
}: {
  value: string
  onChange: (language: string) => void
  disabled?: boolean
}) {
  const { ar, t } = useCopy()
  return (
    <Select
      name="language"
      dir={ar ? 'rtl' : 'ltr'}
      label={t('Language', 'اللغة')}
      value={value}
      onValueChange={onChange}
      disabled={disabled}
      options={[
        { value: 'en', label: 'English' },
        { value: 'ar-eg', label: 'عامية مصرية' },
        { value: 'ar-msa', label: 'فصحى' },
        { value: 'mixed', label: t('Mixed', 'مختلط') },
      ]}
    />
  )
}
