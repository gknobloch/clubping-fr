// The AGR Bas-Rhin's site (#858), in the markup it writes: the Haut-Rhin's
// (agrDirectory.ts) with a sector to each page, the same division played in
// several, and a team engaged through an entente. The clubs' names are the
// site's; every number, person and address here is invented.
import { AGR_TEAM, agrCalendarPage, calendarLink, teamTable } from './agrDirectory'

export const AGR_67_CLUBS = `<form method="post"><select name="club">
	<option value='' selected="selected">Choisir un club dans la liste...</option>
	<option value="670901">BREMMELBACH ETOILE</option><option value="670902">SOULTZ S/F</option><option value="670903">GUNDERSHOFFEN PONGISTE 79</option><option value="670904">ROHRWILLER AS</option><option value="ENT-670901-670902-">ENT. SOULTZ S/F/BREMMELBACH</option>	</select></form>`

export const AGR_67_CLUB = `<span style="font-weight: bold;">CLUB : </span>ROHRWILLER  AS ( 670904 )<BR><BR><span style="font-weight: bold;">Secteur </span>4 ( Haguenau - Wissembourg )<BR><BR><hr><span style="font-weight: bold;">Correspondant : </span>L&eacute;o MOREL<BR><BR><form><textarea cols="40" rows="7" name="correspondant_club_infos">1, rue des Tilleuls
67000 VILLE
leo.morel@example.fr
</textarea></form><BR><hr><span style="font-weight: bold;">Salles : </span><div>Salle des F&ecirc;tes
2, rue des Champs
67410 ROHRWILLER
<hr style="height: 1px;"><BR>`

/** Bremmelbach: a team of its own in the sector, and one through the entente in the département. */
export const AGR_67_TEAMS = `<span style="font-weight: bold;">CLUB : </span>670901 - BREMMELBACH  ETOILE ( Secteur Haguenau - Wissembourg )<hr>${
  teamTable("BREMMELBACH  ETOILE 1 ( engag&eacute;e &agrave; travers l'ENTENTE : ENT. SOULTZ S/F/BREMMELBACH )", '501', 'MESSIEURS - PROMOTION HONNEUR - A')}${
  teamTable('BREMMELBACH  ETOILE 2', '502', 'MESSIEURS - DIVISION I - A')}`

/** Two « Division I » A, a sector each; the Excellence is the département's. */
export const AGR_67_CALENDARS = `<ul><li><a>Erstein - S&eacute;lestat</a><ul><li><a>1ère phase</a><ul>${
  calendarLink('1', 'MESSIEURS', 'DIVISION I', 'A', '1')}</ul></li></ul></li><li><a>Haguenau - Wissembourg</a><ul><li><a>1ère phase</a><ul>${
  calendarLink('1', 'MESSIEURS', 'PROMOTION HONNEUR', 'A', '4')}${calendarLink('1', 'MESSIEURS', 'DIVISION I', 'A', '4')}</ul></li></ul></li><li><a>D&eacute;partemental</a><ul><li><a>1ère phase</a><ul>${
  calendarLink('1', 'MESSIEURS', 'EXCELLENCE', 'A', '99')}</ul></li></ul></li></ul>`

/** The entente's poule, and a club whose name ends with a number. */
export const AGR_67_CALENDAR = agrCalendarPage({ secteur: 'Haguenau - Wissembourg' }, [
  [1, [
    ['Ven 25-09-2026', '20 h00', 'ENT. SOULTZ S/F/BREMMELBACH 1', 'GUNDERSHOFFEN PONGISTE 79 1'],
    ['Jeu 24-09-2026', '20 h15', 'ROHRWILLER AS 1', 'GUNDERSHOFFEN PONGISTE 79 2'],
  ]],
])

const round = (n: number, rows: readonly (readonly [string, string, string])[]) =>
  `<table><tr><td id="cellule_titre_RESULTATS_Details">1ère Phase&nbsp;-&nbsp;<B>Journée ${n}</B></td></tr>${rows.map(([home, away, score]) =>
    `<tr id="cellule_donnees_RESULTATS_Details"><td>${home}</td><td>${away}</td><td>${score}</td></tr>`).join('')}</table>`

/** That poule's results: a forfeit, a penalty and a match of eighteen parties. */
export const AGR_67_RESULTS = round(1, [
  ['ENT. SOULTZ S/F/BREMMELBACH 1', 'GUNDERSHOFFEN PONGISTE 79 1', '18 - F'],
  ['ROHRWILLER AS 1', 'GUNDERSHOFFEN PONGISTE 79 2', '10 - 8'],
]) + round(2, [
  ['GUNDERSHOFFEN PONGISTE 79 2', 'ENT. SOULTZ S/F/BREMMELBACH 1', 'P - 18'],
  ['GUNDERSHOFFEN PONGISTE 79 1', 'ROHRWILLER AS 1', '---'],
])

/** Every page above, as `fetchAgrDirectory` hands them back for the Bas-Rhin. */
export const agr67Page = (ref: { page: string }): string => ({
  clubs: AGR_67_CLUBS, club: AGR_67_CLUB, teams: AGR_67_TEAMS, team: AGR_TEAM, players: '', calendars: AGR_67_CALENDARS,
  calendar: AGR_67_CALENDAR,
}[ref.page] ?? '')
