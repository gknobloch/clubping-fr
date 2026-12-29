import { useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from '@/contexts/AuthContext'
import { DataProvider } from '@/contexts/DataContext'
import { FederationProvider } from '@/contexts/FederationContext'
import { AppShell } from '@/components/AppShell'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { ScrollToTop } from '@/components/ScrollToTop'
import { LoginPage } from '@/pages/LoginPage'
import { HomePage } from '@/pages/HomePage'
import { ClubsPage } from '@/pages/admin/ClubsPage'
import { ClubDetailPage } from '@/pages/admin/ClubDetailPage'
import { SeasonsPage } from '@/pages/admin/SeasonsPage'
import { PhasesPage } from '@/pages/admin/PhasesPage'
import { DivisionsPage } from '@/pages/admin/DivisionsPage'
import { CompetitionsPage } from '@/pages/admin/CompetitionsPage'
import { GroupsPage } from '@/pages/admin/GroupsPage'
import { TeamsPage } from '@/pages/admin/TeamsPage'
import { PlayersPage } from '@/pages/admin/PlayersPage'
import { MatchDaysPage } from '@/pages/admin/MatchDaysPage'
import { MatchDayDetailPage } from '@/pages/MatchDayDetailPage'
import { MyClubPage } from '@/pages/MyClubPage'
import { PlayerDetailPage } from '@/pages/PlayerDetailPage'
import { TeamDetailPage } from '@/pages/TeamDetailPage'
import { ComptePage } from '@/pages/ComptePage'
import { TrainingsPage } from '@/pages/TrainingsPage'
import { PrivacyPage } from '@/pages/PrivacyPage'
import { JoinPage } from '@/pages/JoinPage'
import { ConfirmRequestPage } from '@/pages/ConfirmRequestPage'
import { InvitationPage } from '@/pages/InvitationPage'
import { FirstStepsPage } from '@/pages/FirstStepsPage'
import { RequestsPage } from '@/pages/admin/RequestsPage'
import { DeleteAccountPage } from '@/pages/DeleteAccountPage'
import { SharedGamePage } from '@/pages/SharedGamePage'
import { forgetReturnPath, readReturnPath, rememberReturnPath } from '@/lib/returnPath'

/**
 * /competitions is the general admin's global configuration. A club's side of
 * it — which group each competition is reserved to — is a section of /club
 * since #604, so an old link or bookmark lands there; for a member, on the
 * club itself, the section being its admins' only (#818).
 */
function CompetitionsRoute() {
  const { user } = useAuth()
  if (user?.role === 'general_admin') return <CompetitionsPage />
  return <Navigate to={user?.role === 'club_admin' ? '/club#competitions' : '/club'} replace />
}

function AuthLoading() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100 text-slate-500">
      Chargement…
    </div>
  )
}

function ProtectedLayout() {
  const { isAuthenticated, loading } = useAuth()
  const location = useLocation()
  // Signed in and inside: wherever sign-in was headed has been reached.
  useEffect(() => {
    if (isAuthenticated) forgetReturnPath()
  }, [isAuthenticated])
  if (loading) return <AuthLoading />
  if (!isAuthenticated) {
    // Signing in comes back here (#747): a shared match opened signed out.
    rememberReturnPath(location.pathname + location.search)
    return <Navigate to="/login" replace />
  }
  return <AppShell />
}

function PublicRoute() {
  const { isAuthenticated, loading } = useAuth()
  if (loading) return <AuthLoading />
  if (isAuthenticated) {
    return <Navigate to={readReturnPath() ?? '/'} replace />
  }
  return <LoginPage />
}

export default function App() {
  return (
    <ErrorBoundary>
    <BrowserRouter>
      <ScrollToTop />
      <AuthProvider>
        <DataProvider>
          <FederationProvider>
          <Routes>
          <Route path="/login" element={<PublicRoute />} />
          {/* Public and outside the auth guard on purpose: store reviewers fetch
              this URL anonymously (#356). */}
          {/* Public like the policy pages, and for a stronger reason: this is
              the only way in for a club the app has never heard of, whose
              correspondent has no account and cannot obtain one (#474). */}
          <Route path="/rejoindre" element={<JoinPage />} />
          {/* The club's confirmation step. Public because a correspondent has
              no account: the token in the link is their authorisation (#474). */}
          <Route path="/confirmer-demande" element={<ConfirmRequestPage />} />
          {/* A club invited by a link (#852): public, the token being the way in. */}
          <Route path="/invitation/:token" element={<InvitationPage />} />
          <Route path="/confidentialite" element={<PrivacyPage />} />
          {/* Public for the same reason, and for one more: Google Play prints
              this URL on the listing, and a member who can no longer sign in
              still has to be able to read how to leave (#434). */}
          <Route path="/suppression-compte" element={<DeleteAccountPage />} />
          <Route path="/" element={<ProtectedLayout />}>
            <Route index element={<HomePage />} />
            <Route path="clubs" element={<ClubsPage />} />
            <Route path="clubs/:clubId" element={<ClubDetailPage />} />
            <Route path="demandes" element={<RequestsPage />} />
            <Route path="saisons" element={<SeasonsPage />} />
            <Route path="phases" element={<PhasesPage />} />
            <Route path="divisions" element={<DivisionsPage />} />
            {/* One label in the navigation, two screens behind it (#482): a
                general admin configures the global mapping, a club amends it
                for its own licensees. Same shape as /joueurs, where the route
                is shared and the reach is not. */}
            <Route path="competitions" element={<CompetitionsRoute />} />
            <Route path="groupes" element={<GroupsPage />} />
            <Route path="equipes" element={<TeamsPage />} />
            <Route path="equipes/:id" element={<TeamDetailPage />} />
            <Route path="joueurs" element={<PlayersPage />} />
            <Route path="joueurs/:id" element={<PlayerDetailPage />} />
            <Route path="journees" element={<MatchDaysPage />} />
            {/* Mobile entry point into a single match; renders at any width so a
                shared link works anywhere (#306). */}
            <Route path="journees/:gameId" element={<MatchDayDetailPage />} />
            {/* A shared match (#747): picks the profile that plays it, then
                hands over to the match screen. The only path the app's
                universal links claim. */}
            <Route path="match/:gameId" element={<SharedGamePage />} />
            <Route path="club" element={<MyClubPage />} />
            <Route path="premiers-pas" element={<FirstStepsPage />} />
            <Route path="entrainements" element={<TrainingsPage />} />
            <Route path="compte" element={<ComptePage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </FederationProvider>
        </DataProvider>
      </AuthProvider>
    </BrowserRouter>
    </ErrorBoundary>
  )
}
