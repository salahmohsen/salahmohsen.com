'use client'

import { useConfig, usePayloadAPI, useRowLabel } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'

import { cairoDay, inboundSenderId, OWNER_LABEL } from '../model/correspondence'

type MessageRow = { direction?: string | null; from?: unknown; sentAt?: string | null }

const matchingName = (id: number, person: { id?: unknown; name?: unknown } | null) =>
  person && String(person.id) === String(id) && typeof person.name === 'string' ? person.name : null

const PersonName = ({ id }: { id: number }) => {
  const { config } = useConfig()
  const [{ data, isError, isLoading }] = usePayloadAPI(
    formatAdminURL({ apiRoute: config.routes.api, path: `/people/${id}` }),
    { initialParams: { depth: 0, select: { name: true } } },
  )
  const name = isLoading || isError ? null : matchingName(id, data)
  return <bdi>{name ?? `#${id}`}</bdi>
}

/** Collapsed message row: `YYYY-MM-DD · outbound · Owner` or `YYYY-MM-DD · inbound · <person>`, skipping blank parts. */
export const MessageRowLabel = () => {
  const { data } = useRowLabel<MessageRow>()
  const owner = data.direction === 'outbound' ? OWNER_LABEL : undefined
  const lead = [cairoDay(data.sentAt), data.direction, owner].filter(Boolean).join(' · ')
  const fromId = inboundSenderId(data)
  return (
    <span>
      {lead || 'New message'}
      {fromId !== undefined && (
        <>
          {' · '}
          <PersonName key={fromId} id={fromId} />
        </>
      )}
    </span>
  )
}
