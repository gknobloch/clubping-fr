// Real smartping answers (#853), read on 2026-12-23 from
// https://apiv2.fftt.com/api/public/smartping/…  — organisations trimmed to a
// handful, everything else as served.

/** /organizations (6 of 131). */
export const SMARTPING_ORGANIZATIONS = {
  "items": [
    {
      "id": 71,
      "identifier": "D67",
      "name": "BAS RHIN"
    },
    {
      "id": 72,
      "identifier": "D68",
      "name": "HAUT RHIN"
    },
    {
      "id": 1,
      "identifier": "FEDE",
      "name": "FFTT"
    },
    {
      "id": 14,
      "identifier": "L06",
      "name": "GRAND-EST"
    },
    {
      "id": 16,
      "identifier": "L08",
      "name": "ILE DE FRANCE"
    },
    {
      "id": 4,
      "identifier": "Z05",
      "name": "ZONE 5 (BFC-GE)"
    }
  ]
}

/** /contests?organization=14&type=E */
export const SMARTPING_CONTESTS_GRAND_EST = {
  "items": [
    {
      "id": 19496,
      "name": "FED_Championnat Antilles Guyane",
      "formula": "H"
    },
    {
      "id": 18369,
      "name": "FED_Championnat de France par Equipes Féminin",
      "formula": "H"
    },
    {
      "id": 18368,
      "name": "FED_Championnat de France par Equipes Masculin",
      "formula": "H"
    },
    {
      "id": 18434,
      "name": "FED_Championnat par Equipes Corporatif",
      "formula": null
    },
    {
      "id": 18721,
      "name": "FED_Championnat par Equipes Jeunes",
      "formula": null
    },
    {
      "id": 18384,
      "name": "FED_Coupe Nationale Vétérans",
      "formula": null
    },
    {
      "id": 18385,
      "name": "FED_Interclubs Jeunes",
      "formula": null
    },
    {
      "id": 18404,
      "name": "Championat d'Alsace Jeunes",
      "formula": null
    },
    {
      "id": 18292,
      "name": "Tournoi par Equipes",
      "formula": null
    }
  ]
}

/** /divisions?organization=14&contest=18368&type=E */
export const SMARTPING_DIVISIONS_GRAND_EST = {
  "items": [
    {
      "id": 234020,
      "name": "GE 3 Phase 1 (Phase 1)"
    },
    {
      "id": 234074,
      "name": "GE 1 Phase 2 (Phase 2)"
    },
    {
      "id": 234075,
      "name": "GE 2 Phase 2 (Phase 2)"
    },
    {
      "id": 234142,
      "name": "GE Elite P1 (Phase 1)"
    },
    {
      "id": 234149,
      "name": "GE 6 Phase 1 (Phase 1)"
    },
    {
      "id": 234322,
      "name": "GE 1 Phase 1 (Phase 1)"
    },
    {
      "id": 234461,
      "name": "GE 2 Phase 1 (Phase 1)"
    },
    {
      "id": 234462,
      "name": "GE 3 Phase 2 (Phase 2)"
    },
    {
      "id": 234463,
      "name": "GE 4 Phase 2 (Phase 2)"
    },
    {
      "id": 234527,
      "name": "GE 4 Phase 1 (Phase 1)"
    },
    {
      "id": 234529,
      "name": "GE 5 Phase 2 (Phase 2)"
    },
    {
      "id": 234531,
      "name": "GE 6 Phase 2 (Phase 2)"
    },
    {
      "id": 234532,
      "name": "GE Elite P2 (Phase 2)"
    },
    {
      "id": 234600,
      "name": "GE 5 Phase 1 (Phase 1)"
    },
    {
      "id": 234601,
      "name": "GE 7 Phase 2 (Phase 2)"
    },
    {
      "id": 234612,
      "name": "GE 7 Phase 1 (Phase 1)"
    }
  ]
}

/** /divisions?organization=72&contest=18368&type=E */
export const SMARTPING_DIVISIONS_HAUT_RHIN = {
  "items": [
    {
      "id": 234329,
      "name": "Phase 1 - Departementale 1 (Phase 1)"
    },
    {
      "id": 234330,
      "name": "Phase 1 - Departementale 2 (Phase 1)"
    },
    {
      "id": 234331,
      "name": "Phase 1 - Departementale 3 (Phase 1)"
    },
    {
      "id": 234332,
      "name": "Phase 1 - Departementale 4 (Phase 1)"
    },
    {
      "id": 234453,
      "name": "Departementale 1 - Phase 2 (Phase 2)"
    },
    {
      "id": 234454,
      "name": "Departementale 2 - Phase 2 (Phase 2)"
    },
    {
      "id": 234588,
      "name": "Departementale 4 - Phase 2 (Phase 2)"
    },
    {
      "id": 234678,
      "name": "Departementale 3 - Phase 2 (Phase 2)"
    },
    {
      "id": 234693,
      "name": "Departementale 4 - Phase 2 (Phase 2)"
    },
    {
      "id": 234713,
      "name": "Departementale 1 - Phase 2 (Phase 2)"
    },
    {
      "id": 234735,
      "name": "Phase 1 - Departementale 4 (Phase 1)"
    }
  ]
}

/** /team/pools?division=234142 */
export const SMARTPING_POOLS_GE_ELITE = {
  "items": [
    {
      "id": 1502289,
      "name": "Poule 1"
    },
    {
      "id": 1502290,
      "name": "Poule 2"
    },
    {
      "id": 1502291,
      "name": "Poule 3"
    }
  ]
}

