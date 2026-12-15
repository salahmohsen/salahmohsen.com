import { Link, useRouterState } from '@tanstack/react-router'
import { Check, Languages } from 'lucide-react'
import { useLocale, useTranslations } from 'use-intl'

import { DropdownMenu } from '@/components/arc/dropdown-menu/dropdown-menu'
import { getLocaleDirection, LOCALE_METADATA, SUPPORTED_LOCALES } from '@/shared/config/locale'
import { localizePath, stripLocalePrefix } from '@/shared/lib/locale'

/** Links to the same page in every language, as real anchors that keep the query and the hash. */
export function LanguageSwitcher() {
  const locale = useLocale()
  const t = useTranslations('core.language')
  const { pathname, search, hash } = useRouterState({ select: (state) => state.location })
  const barePath = stripLocalePrefix(pathname)

  return (
    <DropdownMenu
      label={t('menu', { language: LOCALE_METADATA[locale].nativeName })}
      icon={<Languages size={16} strokeWidth={1.8} />}
      iconOnly
      dir={getLocaleDirection(locale)}
      align="end"
      items={SUPPORTED_LOCALES.map((target) => ({
        label: LOCALE_METADATA[target].nativeName,
        checked: target === locale,
        trailing: target === locale ? <Check size={15} strokeWidth={1.8} /> : undefined,
        render: (
          <Link
            to={localizePath(target, barePath)}
            search={search}
            hash={hash}
            lang={target}
            hrefLang={target}
          />
        ),
      }))}
    />
  )
}
