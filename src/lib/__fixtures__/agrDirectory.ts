// The AGR Haut-Rhin's directory and calendars (#857), in the markup its site
// writes — cells left open included. The clubs, teams and dates are the site's;
// every person, licence number and address here is invented.

export const AGR_CLUBS = `<form method="post">
	<select name="club">
	<option value='' selected="selected">Choisir un club dans la liste...</option>
	<option value="680082">BALTZENHEIM AS</option><option value="680090">HIRTZFELDEN MASCH</option><option value="680032">KEMBS  ASL TT</option><option value="680036">LANDSER  ASL</option><option value="680039">LUTTERBACH SG</option><option value="ENT-680039-680072-">ENT. LUTTERBACH/WITTENHEIM</option><option value="680063">SPECHBACH MJC</option>	</select>
</form>`

export const AGR_CLUB = `<span style="font-weight: bold;">CLUB : </span>LANDSER  ASL ( 680036 )<BR><BR><span style="font-weight: bold;">Secteur </span>1 ( Mulhouse )<BR><BR><hr style="width: 100%; height: 2px;"><span style="font-weight: bold;">Correspondant : </span>L&eacute;a DUBOIS<BR><BR>			<form>
			<textarea cols="40" rows="7" name="correspondant_club_infos" maxlength="500" BORDER=0 >1, rue de l&#039;&Eacute;cole
68000 VILLE

P : 07.99.98.00.00
Lea.Dubois@example.fr
lea.dubois@example.fr ; club@example.fr
</textarea>
			</form>
			<BR><hr style="width: 100%; height: 2px;"><span style="font-weight: bold;">Salles : </span><div style="text-align: left; width: 90%; margin-left: 10%; margin-right: 0px;">Salle Communale
Rue du Stade
LANDSER

(Ma-Je-Ve)<hr style="height: 1px;"><BR>	<form method="post" name="form_retour_selection"></form>`

export const teamTable = (name: string, id: string, where: string) => `<table BORDER=0 WIDTH=100% CELLSPACING=0 CELLPADDING=0>
		<tr>
			<td ALIGN="left" VALIGN="top" >
			<B>Equipe : </B>${name}<br><B>Compétition : </B>Championnat ${where}		
			</td>
			<td ALIGN="right" VALIGN="top" >
			<form method="post" name="form_details">
				<INPUT TYPE="hidden" NAME="equipe_details" VALUE="${id}" > 
				<INPUT TYPE="hidden" NAME="numero_club" VALUE="680036" > 
				<input type="submit" value="Détails"/>
			</form>
			</td>
		</tr>
		</table><hr style="width: 100%; height: 2px;">`

export const AGR_TEAMS = `<span style="font-weight: bold;">CLUB : </span>680036 - LANDSER  ASL ( Secteur Mulhouse )<hr>${
  teamTable('LANDSER  ASL 1', '968', 'MESSIEURS - EXCELLENCE - A')}${
  teamTable('LANDSER  ASL 2', '1024', 'MESSIEURS - PROMOTION HONNEUR - A')}`

const INDENT = `<span style="font-weight: bold;">${'&nbsp'.repeat(18)}</span>`
/** « Lucas Martin » (1251100) is the player list's own fixture. */
export const AGR_TEAM = `<span style="font-weight: bold;">Capitaine : </span>DUPONT Gregory (80) ( licence : 351101 )<br><span style="font-weight: bold;">Titulaires : </span><br>${
  INDENT}MARTIN Lucas (70) ( licence : 1251100 )<br>${
  INDENT}BERNARD Jean pierre (80-D) ( licence : 351102 )<br><B>Contact : </B></span><hr style="width: 100%; height: 2px;">`

/** What the site answers a club with: the form its page posts at once. */
export const AGR_PLAYERS_STEP = `<form method="post" name="form_calcul"><input type="hidden" name="club" value="680036" /><input type="hidden" name="simule" value="" /><input type="hidden" name="result_tab_joueurs" value='a:1:{i:0;a:1:{s:3:&quot;nom&quot;;s:6:&quot;MARTIN&quot;;}}' /><input type="hidden" name="affichage" value="OUI" /></form><script>document.form_calcul.submit();</script>`
export const AGR_PLAYERS = `<table style="width:100%;" border="1"><tr id='cellule_titre'><td style="width:20%;">Numéro de licence</td><td style="width:60%;">NOM Prénom</td><td style="width:20%;">Classement actuel</td></tr>
<tr id='cellule_donnees'><td>1251100</td><td>MARTIN Lucas</td><td>70</td></tr>
<tr id='cellule_donnees'><td>351101</td><td>DUPONT Gregory</td><td>80</td></tr>
<tr id='cellule_donnees'><td>351102</td><td>BERNARD Jean-Pierre</td><td>NC-D</td></tr></table>`

export const calendarLink = (phase: string, championnat: string, division: string, poule: string, secteur = '99') =>
  `<li>
			<a onClick="document.form_selection.numero_secteur.value='${secteur}';document.form_selection.phase.value='${phase}';document.form_selection.championnat.value='${championnat}';document.form_selection.division.value='${division}';document.form_selection.poule.value='${poule}';document.form_selection.submit();">
				${poule}			</a>
			</li>`
/** Phase 2 is « 3 » to the site: only the heading says which it is. */
export const AGR_CALENDARS = `<ul class="adxm menu"><li><a>Secteur</a></li><li><a>Départemental</a><ul><li><a>Phase</a></li><li><a>1ère phase</a><ul>${
  calendarLink('1', 'MESSIEURS', 'EXCELLENCE', 'A')}${calendarLink('1', 'MESSIEURS', 'PROMOTION HONNEUR', 'A')}${
  calendarLink('1', 'JEUNES', 'CADETS', 'A')}</ul></li><li><a>2ème phase</a><ul>${
  calendarLink('3', 'MESSIEURS', 'PROMOTION HONNEUR', 'A')}</ul></li></ul></li></ul>`

/** The form the calendar page posts at once, once a poule is chosen. */
export const AGR_CALENDAR_STEP = `<form method="post" name="form_renvoi"><input type="hidden" name="numero_secteur" value="99" /><input type="hidden" name="nom_secteur" value="D&eacute;partemental" /><input type="hidden" name="consultation" value="OUI" /></form>`

const row = ([date, time, home, away]: readonly string[]) => `<tr>
							<td align="center" valign="middle">
								${date}								</td>
								<td align="center" valign="middle">
								${time}							
							<td align="center" valign="middle">${home} </td>
							<td align="center" valign="middle">${away} </td>
						</tr>`

export const agrCalendarPage = (
  { championnat = 'MESSIEURS', division = 'PROMOTION HONNEUR', phase = '1&egrave;re', notes = '', secteur = 'D&eacute;partemental', poule = 'A' },
  journees: ReadonlyArray<readonly [number, ReadonlyArray<readonly string[]>]>,
) => `<table><tr>
				  <td>
					CHAMPIONNAT : ${championnat}  -  ${division}  -  poule ${poule} <BR>SECTEUR : ${secteur}  -  ${phase} Phase <BR>				  </td>
				</tr></table>${journees.map(([n, rows]) => `<BR>Journée ${n} 				<table border="1">${rows.map(row).join('')}</table>`).join('')}
	Commentaires : <form><TEXTAREA rows="8" cols="80" name="commentaires" >${notes}</TEXTAREA></form>`

/** Landser 2's poule, cut to two journées: a bye, and a journée past New Year. */
export const AGR_CALENDAR = agrCalendarPage({ notes: 'CALENDRIER DEFINITIF\nSPECHBACH 2 JOUE A L&#039;&Eacute;COLE' }, [
  [1, [
    ['Ven 25-09-2026', '20 h00', 'LANDSER  ASL 2', 'KEMBS  ASL TT 4'],
    ['Jeu 24-09-2026', '20 h15', 'SPECHBACH MJC 2', 'LUTTERBACH SG 1'],
    ['------', '---', 'X', 'RELACHE'],
  ]],
  [2, [
    ['Mar 12-01-2027', '20 h00', 'KEMBS  ASL TT 4', 'SPECHBACH MJC 2'],
    ['Mer 13-01-2027', '20 h00', 'LUTTERBACH SG 1', 'LANDSER  ASL 2'],
    ['------', '---', 'RELACHE', 'X'],
  ]],
])

/** The cadets, where Landser fields nobody — numbers its clubs also use among the seniors. */
export const AGR_YOUTH_CALENDAR = agrCalendarPage({ championnat: 'JEUNES', division: 'CADETS' }, [
  [1, [['Mer 18-11-2026', '17 h30', 'BALTZENHEIM AS 1', 'HIRTZFELDEN MASCH 1']]],
])

/** Every page above, as `fetchAgrDirectory` hands them back. */
export const agrPage = (ref: { page: string; championnat?: string }): string => ({
  clubs: AGR_CLUBS, club: AGR_CLUB, teams: AGR_TEAMS, team: AGR_TEAM, players: AGR_PLAYERS, calendars: AGR_CALENDARS,
  calendar: ref.championnat === 'JEUNES' ? AGR_YOUTH_CALENDAR : AGR_CALENDAR,
}[ref.page] ?? '')
