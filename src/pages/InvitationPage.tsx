import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { BrandMark } from '@/components/BrandMark'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS, TEXT_TARGET_CLASS } from '@/components/Button'
import { useAuth } from '@/contexts/AuthContext'
import {
  DECLINE_REASON_MAX, DECLINE_REASONS, INVITATION_REFUSAL_MESSAGES, isOpenInvitation,
} from '@/lib/clubInvitations'
import {
  acceptInvitation, declineInvitation, openInvitation, requestInvitationCode, verifyInvitationCode,
  type OpenedInvitation,
} from '@/lib/invitationsApi'

/**
 * A club invited by a link (#852): the address, a code sent to it, a name —
 * and the club is theirs to administer, signed in.
 *
 * Public, like /rejoindre, but the other way round: the general admin wrote
 * first, so nothing waits on a decision here. What the page proves is that
 * whoever opened the link holds the address it was sent to; the link alone
 * shows the club's name and opens nothing.
 */
type Step = 'loading' | 'closed' | 'email' | 'code' | 'confirm' | 'decline' | 'declined'

export function InvitationPage() {
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const { adoptSession } = useAuth()
  const [step, setStep] = useState<Step>('loading')
  const [invitation, setInvitation] = useState<OpenedInvitation | null>(null)
  const [closed, setClosed] = useState('')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [devCode, setDevCode] = useState('')
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [licence, setLicence] = useState('')
  const [reason, setReason] = useState('')
  const [otherReason, setOtherReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    openInvitation(token)
      .then((r) => {
        if (cancelled) return
        setInvitation(r)
        if (isOpenInvitation(r.status) && !r.blocked) return setStep('email')
        setClosed(r.blocked
          ? 'Nous devons d’abord mettre à jour la fiche de votre club. Répondez au message d’invitation : nous vous enverrons un nouveau lien.'
          : INVITATION_REFUSAL_MESSAGES[r.status as 'expired' | 'revoked' | 'accepted' | 'declined'])
        setStep(r.status === 'declined' ? 'declined' : 'closed')
      })
      .catch((e: Error) => {
        if (cancelled) return
        setClosed(e.message)
        setStep('closed')
      })
    return () => { cancelled = true }
  }, [token])

  /** One request at a time, its refusal said where the form is. */
  const run = (action: () => Promise<void>) => async (e?: FormEvent) => {
    e?.preventDefault()
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const sendCode = run(async () => {
    const r = await requestInvitationCode(token, email.trim())
    setDevCode(r.devCode ?? '')
    setCode('')
    setStep('code')
  })
  const checkCode = run(async () => {
    const r = await verifyInvitationCode(token, email.trim(), code.trim())
    setFirstName((v) => v || r.firstName)
    setLastName((v) => v || r.lastName)
    setStep('confirm')
  })
  const accept = run(async () => {
    const session = await acceptInvitation({
      token, email: email.trim(), code: code.trim(), firstName: firstName.trim(), lastName: lastName.trim(), licence: licence.trim(),
    })
    // Together: the session arriving first would unmount this page mid-step.
    navigate(invitation?.hasAdmin ? '/club' : '/premiers-pas', { replace: true })
    adoptSession(session)
  })
  const decline = run(async () => {
    await declineInvitation({ token, email: email.trim(), reason: reason === OTHER ? otherReason.trim() : reason })
    setStep('declined')
  })

  const go = (to: Step) => { setError(''); setStep(to) }
  const club = invitation?.clubName ?? ''
  const licenceName = invitation?.federations.some((f) => f.id === 'fftt') === false ? 'AGR' : 'FFTT'

  return (
    <Layout title={step === 'decline' || step === 'declined' ? 'Ne plus être contacté' : 'Votre club est invité'}>
      {step === 'loading' && <p className="text-sm text-slate-500">Chargement…</p>}

      {step === 'closed' && (
        <div>
          <p className="font-display text-lg font-semibold text-slate-800">Ce lien ne peut pas être utilisé</p>
          <p className="mt-2 text-sm text-slate-600">{closed}</p>
          {invitation?.status === 'accepted' && (
            <Link to="/login" className={`mt-4 w-full ${PRIMARY_BUTTON_CLASS}`}>Se connecter</Link>
          )}
        </div>
      )}

      {invitation && (step === 'email' || step === 'code' || step === 'confirm') && (
        <>
          <p className="font-display text-lg font-semibold text-slate-800">{club}</p>
          <p className="text-xs text-slate-500">
            {invitation.federations.map((f) => `${f.id === 'fftt' ? 'FFTT' : 'AGR'} n° ${f.number}`).join(' · ')}
          </p>
        </>
      )}

      {step === 'email' && (
        <form onSubmit={sendCode}>
          <p className="mt-3 text-sm text-slate-600">
            Club Ping réunit le calendrier, les disponibilités et les compositions de vos équipes. En
            acceptant, vous administrez votre club sur Club Ping : ses licenciés, ses équipes et ses matchs.
          </p>
          {invitation?.hasAdmin && (
            <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
              Ce club est déjà sur Club Ping et a un administrateur. Vous le deviendrez aussi, à ses côtés.
            </p>
          )}
          <Field id="invitation-email" label="Votre adresse e-mail" hint="Celle à laquelle vous avez reçu l’invitation.">
            <input
              id="invitation-email" type="email" autoComplete="email" required value={email}
              onChange={(e) => setEmail(e.target.value)} className={INPUT_CLASS}
            />
          </Field>
          <Failure message={error} />
          <button type="submit" disabled={busy} className={SUBMIT_CLASS}>
            {busy ? 'Envoi…' : 'Recevoir un code'}
          </button>
        </form>
      )}

      {step === 'code' && (
        <form onSubmit={checkCode}>
          <p className="mt-3 text-sm text-slate-600">
            Un code à 6 chiffres vient d’être envoyé à <span className="font-medium text-slate-800">{email.trim()}</span>.
          </p>
          {devCode && <p className="mt-2 text-xs text-slate-500">Code de test : {devCode}</p>}
          <Field id="invitation-code" label="Code reçu par e-mail">
            <input
              id="invitation-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              className={`${INPUT_CLASS} text-center font-mono text-lg tracking-widest`}
            />
          </Field>
          <Failure message={error} />
          <button type="submit" disabled={busy || code.length !== 6} className={SUBMIT_CLASS}>
            {busy ? 'Vérification…' : 'Continuer'}
          </button>
          <button type="button" onClick={() => go('email')} className={LINK_CLASS}>
            Changer d’adresse ou renvoyer un code
          </button>
        </form>
      )}

      {step === 'confirm' && (
        <form onSubmit={accept}>
          <div className="grid gap-x-3 sm:grid-cols-2">
            <Field id="invitation-first-name" label="Prénom">
              <input id="invitation-first-name" autoComplete="given-name" required value={firstName}
                onChange={(e) => setFirstName(e.target.value)} className={INPUT_CLASS} />
            </Field>
            <Field id="invitation-last-name" label="Nom">
              <input id="invitation-last-name" autoComplete="family-name" required value={lastName}
                onChange={(e) => setLastName(e.target.value)} className={INPUT_CLASS} />
            </Field>
          </div>
          <Field
            id="invitation-licence" label={`N° de licence ${licenceName} (facultatif)`}
            hint="Si vous jouez dans ce club : vous serez reconnu à l’import des licenciés."
          >
            <input id="invitation-licence" inputMode="numeric" value={licence}
              onChange={(e) => setLicence(e.target.value)} className={INPUT_CLASS} />
          </Field>
          <p className="mt-4 text-sm text-slate-600">
            Je confirme vouloir administrer <span className="font-medium text-slate-800">{club}</span> sur Club Ping.
          </p>
          <Failure message={error} />
          <button type="submit" disabled={busy} className={SUBMIT_CLASS}>
            {busy ? 'Enregistrement…' : 'Je confirme'}
          </button>
        </form>
      )}

      {(step === 'email' || step === 'code') && (
        <div className="mt-4 border-t border-slate-100 pt-3">
          <button type="button" onClick={() => go('decline')} className={LINK_CLASS}>
            Ne plus me contacter
          </button>
        </div>
      )}

      {step === 'decline' && (
        <form onSubmit={decline}>
          <p className="text-sm text-slate-600">
            {club} ne recevra plus de message de notre part. Si vous le souhaitez, dites-nous pourquoi :
            c’est ce qui nous aide à améliorer Club Ping.
          </p>
          <fieldset className="mt-3">
            <legend className="text-sm font-medium text-slate-700">Motif (facultatif)</legend>
            {[...DECLINE_REASONS, OTHER].map((r) => (
              <label key={r} className="flex min-h-11 items-center gap-2 text-sm text-slate-700 md:min-h-9">
                <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="h-5 w-5 md:h-4 md:w-4" />
                {r}
              </label>
            ))}
          </fieldset>
          {reason === OTHER && (
            <Field id="invitation-reason" label="Votre motif">
              <textarea id="invitation-reason" rows={3} maxLength={DECLINE_REASON_MAX} value={otherReason}
                onChange={(e) => setOtherReason(e.target.value)} className={INPUT_CLASS} />
            </Field>
          )}
          <Failure message={error} />
          <button type="submit" disabled={busy} className={SUBMIT_CLASS}>
            {busy ? 'Envoi…' : 'Confirmer : ne plus me contacter'}
          </button>
          <button type="button" onClick={() => go('email')} className={`mt-2 w-full ${NEUTRAL_BUTTON_CLASS}`}>
            Retour à l’invitation
          </button>
        </form>
      )}

      {step === 'declined' && (
        <p className="text-sm text-slate-600">
          C’est noté : {club} ne recevra plus d’invitation. Merci de votre réponse.
        </p>
      )}
    </Layout>
  )
}

const OTHER = 'Autre raison'
const INPUT_CLASS =
  'mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 md:min-h-0'
const SUBMIT_CLASS = `mt-4 w-full ${PRIMARY_BUTTON_CLASS} disabled:opacity-50`
const LINK_CLASS = `w-full justify-center text-sm font-medium text-slate-500 hover:text-slate-700 ${TEXT_TARGET_CLASS}`

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="mt-4">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">{label}</label>
      {children}
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  )
}

function Failure({ message }: { message: string }) {
  if (!message) return null
  return <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{message}</p>
}

function Layout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-slate-50 to-slate-100 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="flex h-20 w-20 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-slate-200">
            <BrandMark className="h-14 w-14 text-slate-800" title="Club Ping" />
          </span>
          <h1 className="mt-5 font-display text-2xl font-semibold tracking-tight text-slate-800">{title}</h1>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">{children}</div>
        <p className="mt-6 text-center text-xs text-slate-400">
          <Link className="underline hover:text-slate-600" to="/confidentialite">Politique de confidentialité</Link>
        </p>
      </div>
    </div>
  )
}
