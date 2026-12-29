import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { ClubDetailView, ChannelIcon, channelTypeLabel } from '@/components/ClubDetailView'
import { ClubAdmins } from '@/components/ClubAdmins'
import { ClubMemberGroups } from '@/components/ClubMemberGroups'
import { ClubTrainings } from '@/components/ClubTrainings'
import { ClubCompetitions } from '@/components/ClubCompetitions'
import { FederationSwitch } from '@/components/FederationSwitch'
import { useClubFederation } from '@/contexts/FederationContext'
import { ClubLogo } from '@/components/ClubLogo'
import { IdentityCard } from '@/components/IdentityCard'
import { HeaderAction, TEXT_TARGET_CLASS } from '@/components/Button'
import { ChevronRightIcon, EditIcon } from '@/components/icons'
import { firstStepsLeft, viewerFirstSteps } from '@/lib/firstSteps'
import { affiliationsLine } from '@/lib/federations'

export function MyClubPage() {
  const { user } = useAuth()
  const { clubs, users, federations, clubFirstSteps, players, playerSeasonLicences, teams, phases, games } = useAppData()
  const [editing, setEditing] = useState(false)

  const clubId = user?.clubId ?? null
  const currentClub = clubId
    ? (clubs.find((c) => c.id === clubId) ?? null)
    : null
  const stepsLeft = firstStepsLeft(viewerFirstSteps(user, { clubs, users, clubFirstSteps, players, playerSeasonLicences, teams, phases, games }))
  const canEdit = user !== null && user.role === 'club_admin'
  // Its administrators and its competitions are one federation's (#877).
  const side = useClubFederation(currentClub ?? undefined)

  // A link to one section (/club#competitions, where the old Compétitions
  // screen now leads) lands on it. React Router does not follow an anchor by
  // itself, and the section only exists once the club has loaded.
  const { hash } = useLocation()
  useEffect(() => {
    if (hash && currentClub) document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [hash, currentClub])

  if (!clubId) {
    return <Navigate to="/" replace />
  }

  if (!currentClub) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <p className="text-slate-600">Club introuvable.</p>
      </div>
    )
  }

  const federationSwitch = side.federationId && (
    <FederationSwitch options={side.options} value={side.federationId} onChange={side.choose} />
  )

  if (editing) {
    return (
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <h1 className="font-display text-2xl font-semibold text-slate-800">{currentClub.displayName}</h1>
          <button
            type="button"
            onClick={() => setEditing(false)}
            className={`text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}
          >
            Terminé
          </button>
        </div>
        {federationSwitch}
        <ClubDetailView club={currentClub} canEdit idPrefix="my-club" />
        <ClubAdmins clubId={currentClub.id} federationId={side.federationId} idPrefix="my-club" variant="section" />
        <ClubMemberGroups clubId={currentClub.id} idPrefix="my-club" variant="section" />
        <ClubCompetitions clubId={currentClub.id} federationId={side.federationId} idPrefix="my-club" variant="section" />
        <ClubTrainings clubId={currentClub.id} idPrefix="my-club" variant="section" />
      </div>
    )
  }

  const addresses = currentClub.addresses ?? []
  const channels = [...(currentClub.channels ?? [])].sort((a, b) => a.sortOrder - b.sortOrder)

  return (
    <div className="space-y-5">
      {/* Identity */}
      <IdentityCard
        leading={<ClubLogo clubId={currentClub.id} logoUpdatedAt={currentClub.logoUpdatedAt} sizeClass="h-11 w-11 sm:h-14 sm:w-14" />}
        title={currentClub.displayName}
        trailing={
          canEdit && (
            <HeaderAction icon={<EditIcon />} label="Modifier" onClick={() => setEditing(true)} />
          )
        }
      >
        {/* Every federation once there is more than one (#643). */}
        <p className="text-slate-500">
          {affiliationsLine(currentClub, (id) => federations.find((f) => f.id === id)?.shortName ?? id.toUpperCase())}
        </p>
        {side.options.length > 1 && <div className="mt-2">{federationSwitch}</div>}
      </IdentityCard>

      {/* A club just come in by an invitation (#852), until it is running. */}
      {stepsLeft !== null && (
        <Link
          to="/premiers-pas"
          className="flex min-h-11 items-center gap-3 rounded-2xl border border-amber-200 bg-white px-5 py-3 shadow-sm hover:bg-slate-50"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-slate-800">Premiers pas</span>
            <span className="block text-sm text-slate-600">
              {stepsLeft === 1 ? 'Il reste une étape' : `Il reste ${stepsLeft} étapes`}
            </span>
          </span>
          <ChevronRightIcon className="h-4 w-4 shrink-0 text-slate-400" />
        </Link>
      )}

      {/* Addresses */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Adresses</h3>
        {addresses.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">Aucune adresse.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {addresses.map((a) => (
              <li key={a.id} className="rounded-lg border border-slate-100 px-3 py-2 text-sm">
                <span className="font-medium text-slate-800">{a.label}</span>
                {a.isDefault && (
                  <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                    Par défaut
                  </span>
                )}
                <p className="text-slate-500">
                  {a.street}, {a.postalCode} {a.city}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Communication channels */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Canaux de communication</h3>
        {channels.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">Aucun canal.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {channels.map((ch) => (
              // The row is the target, not the label inside it (#377): the
              // border reads as a button, so that is where the thumb lands.
              // The <a> fills the <li> and carries the padding itself.
              <li key={ch.id} className="rounded-lg border border-slate-100 text-sm">
                <a
                  href={ch.link}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-11 w-full items-center gap-2 px-3 py-2 hover:underline md:min-h-0"
                >
                  <span className="shrink-0 text-slate-400">
                    <ChannelIcon type={ch.type} />
                  </span>
                  <span className="min-w-0 truncate font-medium text-slate-800">
                    {ch.displayName?.trim() || channelTypeLabel(ch.type)}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Who to ask, for everyone; the controls appear only for those who may
          use them (#474). */}
      <ClubAdmins clubId={currentClub.id} federationId={side.federationId} idPrefix="my-club" variant="section" />

      {/* The club's groups (#602): everyone reads them and follows one to its
          members; only an admin creates and fills them. */}
      <ClubMemberGroups clubId={currentClub.id} idPrefix="my-club" variant="section" />

      {/* Which group each competition is reserved to (#604) — after the groups,
          since that is what it chooses among. Its own screen until #604. The
          admins' only (#818): its table — who each team already fields, who
          the group leaves out — is for sorting members into a group, and a
          member reading it learnt nothing about themselves. */}
      {canEdit && <ClubCompetitions clubId={currentClub.id} federationId={side.federationId} idPrefix="my-club" variant="section" />}

      {/* The club's training series (#608): what it trains, when, where and
          for whom. Their sessions are on the Entraînements page. */}
      <ClubTrainings clubId={currentClub.id} idPrefix="my-club" variant="section" />
    </div>
  )
}
