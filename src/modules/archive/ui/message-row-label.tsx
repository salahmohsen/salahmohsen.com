'use client'

import { useConfig, usePayloadAPI, useRowLabel } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'

import { cairoDay, OWNER_LABEL } from '../model/correspondence'
import { positiveRelationId } from '../model/entry-links'

type MessageRow = { direction?: string | null; from?: unknown; sentAt?: string | null }

const PersonName = ({ id }: { id: number }) => {
  const { config } = useConfig()
  const [{ data, isError, isLoading }] = usePayloadAPI(
    formatAdminURL({ apiRoute: config.routes.api, path: `/people/${id}` }),
    { initialParams: { depth: 0, select: { name: true } } },
  )
  const resolved =
    !isLoading && !isError && String(data.id) === String(id) && typeof data.name === 'string'
  return <bdi>{resolved ? data.name : `#${id}`}</bdi>
}

/** Collapsed message row: `YYYY-MM-DD · outbound · Owner` or `YYYY-MM-DD · inbound · <person>`, skipping blank parts. */
export const MessageRowLabel = () => {
  const { data } = useRowLabel<MessageRow>()
  const lead = [cairoDay(data.sentAt), data.direction].filter(Boolean).join(' · ')
  const fromId = data.direction === 'inbound' ? positiveRelationId(data.from) : undefined
  const who =
    data.direction === 'outbound' ? (
      OWNER_LABEL
    ) : fromId === undefined ? null : (
      <PersonName key={String(fromId)} id={fromId} />
    )
  if (!lead && !who) return <span>New message</span>
  return (
    <span>
      {lead}
      {lead && who ? ' · ' : ''}
      {who}
    </span>
  )
}
