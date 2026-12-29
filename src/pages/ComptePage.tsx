import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { useConfirm } from '@/components/useConfirm'
import { Avatar } from '@/components/Avatar'
import { IdentityCard } from '@/components/IdentityCard'
import { ProfileList } from '@/components/ProfileSwitcher'
import { PersonDelegates } from '@/components/PersonDelegates'
import { hasOtherProfiles } from '@/lib/profiles'
import { CONTACT_EMAIL, problemMailto } from '@/lib/contact'
import { SITE_VERSION } from '@/lib/reportError'
import { fileToAvatar } from '@/lib/avatarFile'
import { getTeamName } from '@/lib/teamName'
import { currentRankings } from '@/lib/ranking'
import { addressOwner, addressTakenMessage } from '@/lib/addressOwner'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS, TEXT_TARGET_CLASS } from '@/components/Button'
import { licenceLabel, licencesOf } from '@/lib/licences'
import { activePhaseIdsOf, clubFederationIds } from '@/lib/federations'

export function ComptePage() {
  const { user, displayName, roleLabel, logout, profiles } = useAuth()
  const { players, users = [], clubs, federations = [], teams, phases, playerPhasePoints, updatePlayer, setAvatar, removeAvatar } = useAppData()
  const navigate = useNavigate()
  const fileRef = useRef<HTMLInputElement>(null)
  const [confirm, confirmDialog] = useConfirm()

  const me = user?.isPlayer ? players.find((p) => p.id === user.id) : undefined
  const myClub = clubs.find((c) => c.id === (me?.clubId ?? user?.clubId))
  // Each federation of the club has its active phase (#645), and its own
  // ranking — points at the FFTT, a classement at the AGR (#646).
  const myFederations = myClub ? clubFederationIds(myClub) : ['fftt']
  const activePhaseIds = activePhaseIdsOf(phases, myFederations)
  const myTeams = me ? teams.filter((t) => activePhaseIds.includes(t.phaseId) && t.playerIds.includes(me.id)) : []
  const rankings = currentRankings({
    playerId: me?.id, federationIds: myFederations, phases, rows: playerPhasePoints,
  })
  const rankingRowLabel = (r: { federationId: string; label: string }) =>
    rankings.length > 1 ? `${r.label} ${federations.find((f) => f.id === r.federationId)?.shortName ?? r.federationId}` : r.label

  const [uploading, setUploading] = useState(false)
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({ email: '', phone: '', birthDate: '', birthPlace: '' })
  const [refusal, setRefusal] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !me) return
    try {
      setUploading(true)
      const { base64, contentType } = await fileToAvatar(file)
      await setAvatar(me.id, base64, contentType)
    } catch {
      window.alert("La photo n'a pas pu être enregistrée.")
    } finally {
      setUploading(false)
    }
  }

  function startEdit() {
    if (!me) return
    setForm({
      email: me.email ?? '',
      phone: me.phone ?? '',
      birthDate: me.birthDate ?? '',
      birthPlace: me.birthPlace ?? '',
    })
    setRefusal(null)
    setEditing(true)
  }

  // E-mail is the sign-in identifier, so you may not take your own away: there
  // is no way back in without one. A member who has none is a different case —
  // they must still be able to edit the rest of their details, and an admin can
  // clear anyone's address from the Joueurs page (#315).
  const removingOwnEmail = !!me?.email && !form.email.trim()
  // One address, one person (#655, 4 bis) — judged only when it changes.
  const emailOwner = me && form.email.trim().toLowerCase() !== (me.email ?? '').trim().toLowerCase()
    ? addressOwner(form.email, users, { personId: me.personId, id: me.id })
    : undefined

  // An address somebody of another club uses is the API's to refuse (#870):
  // the form stays open and says so, until the address is typed again.
  async function saveEdit() {
    if (!me || removingOwnEmail || emailOwner) return
    setSaving(true)
    const refused = await updatePlayer(me.id, {
      ...(form.email.trim() !== (me.email ?? '') ? { email: form.email.trim() } : {}),
      phone: form.phone || undefined,
      birthDate: form.birthDate || undefined,
      birthPlace: form.birthPlace || undefined,
    })
    setSaving(false)
    if (refused) {
      setRefusal(refused)
      return
    }
    setEditing(false)
  }

  async function handleLogout() {
    if (await confirm({ title: 'Se déconnecter ?', confirmLabel: 'Se déconnecter' })) {
      logout()
      navigate('/login', { replace: true })
    }
  }

  return (
    <div className="space-y-5">
      {confirmDialog}
      {/* Identity + avatar */}
      <IdentityCard
        leading={
          <div className="relative shrink-0">
            {me ? (
              <Avatar playerId={me.id} avatarUpdatedAt={me.avatarUpdatedAt} firstName={me.firstName} lastName={me.lastName} sizeClass="h-11 w-11 sm:h-14 sm:w-14" />
            ) : (
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-200 text-base font-bold text-slate-500 sm:h-14 sm:w-14 sm:text-xl">
                {(user?.email?.[0] ?? '?').toUpperCase()}
              </span>
            )}
            {uploading && (
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 text-xs font-medium text-white">
                …
              </span>
            )}
          </div>
        }
        title={displayName}
      >
        <p className="text-slate-500">{roleLabel}</p>
        {me && (
          <div className="mt-2 flex items-center gap-4 text-sm">
            <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading} className={`font-medium text-accent-600 hover:text-accent-800 disabled:opacity-50 ${TEXT_TARGET_CLASS}`}>
              Changer la photo
            </button>
            {me.avatarUpdatedAt && (
              <button type="button" onClick={() => removeAvatar(me.id)} disabled={uploading} className={`font-medium text-slate-500 hover:text-slate-700 disabled:opacity-50 ${TEXT_TARGET_CLASS}`}>
                Supprimer
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onPickFile} />
          </div>
        )}
      </IdentityCard>

      {/* Coordonnées */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Coordonnées</h2>
          {me && !editing && (
            <button type="button" onClick={startEdit} className={`text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}>
              Modifier
            </button>
          )}
        </div>

        {!me ? (
          <dl className="mt-2 divide-y divide-slate-100">
            <InfoRow label="Email" value={user?.email ?? '—'} />
          </dl>
        ) : editing ? (
          <div className="mt-3 space-y-3">
            <Field label="Email" type="email" value={form.email} onChange={(v) => { setRefusal(null); setForm((f) => ({ ...f, email: v })) }} />
            {(emailOwner || refusal) && (
              <p role="alert" className="text-sm text-red-600">{emailOwner ? addressTakenMessage(emailOwner) : refusal}</p>
            )}
            {removingOwnEmail && (
              <p className="text-sm text-red-600">
                Votre adresse e-mail sert à vous connecter : vous ne pouvez pas la supprimer vous-même.
              </p>
            )}
            <Field label="Téléphone" value={form.phone} onChange={(v) => setForm((f) => ({ ...f, phone: v }))} />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date de naissance" placeholder="JJ/MM/AAAA" value={form.birthDate} onChange={(v) => setForm((f) => ({ ...f, birthDate: v }))} />
              <Field label="Lieu de naissance" value={form.birthPlace} onChange={(v) => setForm((f) => ({ ...f, birthPlace: v }))} />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setEditing(false)} className={NEUTRAL_BUTTON_CLASS}>
                Annuler
              </button>
              <button type="button" onClick={saveEdit} disabled={removingOwnEmail || !!emailOwner || saving} className={PRIMARY_BUTTON_CLASS}>
                Enregistrer
              </button>
            </div>
          </div>
        ) : (
          <dl className="mt-2 divide-y divide-slate-100">
            {me.email && <InfoRow label="Email" value={me.email} />}
            {me.phone && <InfoRow label="Téléphone" value={me.phone} />}
            {me.birthDate && <InfoRow label="Date de naissance" value={me.birthDate} />}
            {me.birthPlace && <InfoRow label="Lieu de naissance" value={me.birthPlace} />}
            {licencesOf(me).map((l) => (
              <InfoRow key={l.federationId} label={licenceLabel(l.federationId, federations)} value={l.number} />
            ))}
          </dl>
        )}
      </section>

      {/* Profil */}
      {me && (myClub || myTeams.length > 0) && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Profil</h2>
          <dl className="mt-2 divide-y divide-slate-100">
            {myClub && <InfoRow label="Club" value={myClub.displayName} />}
            {rankings.map((r) => <InfoRow key={r.federationId} label={rankingRowLabel(r)} value={r.value} />)}
            {myTeams.map((t) => (
              <div key={t.id} className="flex items-center justify-between py-2.5">
                <dt className="text-sm text-slate-500">Équipe</dt>
                <dd>
                  <Link to={`/equipes/${t.id}`} className={`text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}>
                    {getTeamName(t, clubs)}
                  </Link>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {/* Profils — one person in several clubs, the people they manage (#655),
          and #640's shared addresses until they are cleaned up */}
      {hasOtherProfiles(profiles, user?.id) && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Mes profils</h2>
          <p className="mt-1 text-sm text-slate-500">
            Votre compte donne accès à plusieurs profils : vos clubs, et ceux des personnes
            que vous gérez. Touchez-en un pour l’ouvrir.
          </p>
          <div className="mt-3">
            <ProfileList />
          </div>
        </section>
      )}

      {/* Délégations (#655): who may open my profiles, and whose I may open */}
      {user?.personId && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Délégations</h2>
          <p className="mt-1 mb-3 text-sm text-slate-500">
            Un délégué ouvre vos profils avec son propre compte — un parent pour son enfant.
          </p>
          <PersonDelegates personId={user.personId} mode="self" idPrefix="compte" />
        </section>
      )}

      {/* Signaler un problème (#887) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Aide</h2>
        <p className="mt-1 text-sm text-slate-500">
          Quelque chose ne marche pas, ou manque ? Écrivez-nous à {CONTACT_EMAIL}.
        </p>
        <a
          href={problemMailto({ version: SITE_VERSION, device: navigator.userAgent })}
          className={`mt-1 text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}
        >
          Signaler un problème
        </a>
      </section>

      {/* Logout */}
      <button
        type="button"
        onClick={handleLogout}
        className="w-full rounded-2xl border border-red-200 bg-accent-50 py-3 text-sm font-semibold text-red-600 hover:bg-red-50"
      >
        Déconnexion
      </button>
    </div>
  )
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between py-2.5">
      <dt className="text-sm text-slate-500">{label}</dt>
      <dd className="text-sm font-medium text-slate-800">{value}</dd>
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  type = 'text',
  placeholder,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  type?: string
  placeholder?: string
}) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-slate-700">{label}</span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
      />
    </label>
  )
}
