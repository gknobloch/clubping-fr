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


/** /team/pools?division=234612 — GE 7 Phase 1, 45 pools, listed in text order (#853). */
export const SMARTPING_POOLS_GE7 = {
  "items": [
    {
      "id": 1509486,
      "name": "Poule 1"
    },
    {
      "id": 1509503,
      "name": "Poule 10"
    },
    {
      "id": 1509504,
      "name": "Poule 11"
    },
    {
      "id": 1509487,
      "name": "Poule 12"
    },
    {
      "id": 1509505,
      "name": "Poule 13"
    },
    {
      "id": 1509506,
      "name": "Poule 14"
    },
    {
      "id": 1509507,
      "name": "Poule 15"
    },
    {
      "id": 1509508,
      "name": "Poule 16"
    },
    {
      "id": 1509509,
      "name": "Poule 17"
    },
    {
      "id": 1509510,
      "name": "Poule 18"
    },
    {
      "id": 1509511,
      "name": "Poule 19"
    },
    {
      "id": 1509495,
      "name": "Poule 2"
    },
    {
      "id": 1509512,
      "name": "Poule 20"
    },
    {
      "id": 1509513,
      "name": "Poule 21"
    },
    {
      "id": 1509514,
      "name": "Poule 22"
    },
    {
      "id": 1509488,
      "name": "Poule 23"
    },
    {
      "id": 1509515,
      "name": "Poule 24"
    },
    {
      "id": 1509516,
      "name": "Poule 25"
    },
    {
      "id": 1509517,
      "name": "Poule 26"
    },
    {
      "id": 1509518,
      "name": "Poule 27"
    },
    {
      "id": 1509519,
      "name": "Poule 28"
    },
    {
      "id": 1509520,
      "name": "Poule 29"
    },
    {
      "id": 1509496,
      "name": "Poule 3"
    },
    {
      "id": 1509521,
      "name": "Poule 30"
    },
    {
      "id": 1509522,
      "name": "Poule 31"
    },
    {
      "id": 1509523,
      "name": "Poule 32"
    },
    {
      "id": 1509524,
      "name": "Poule 33"
    },
    {
      "id": 1509489,
      "name": "Poule 34"
    },
    {
      "id": 1509525,
      "name": "Poule 35"
    },
    {
      "id": 1509526,
      "name": "Poule 36"
    },
    {
      "id": 1509527,
      "name": "Poule 37"
    },
    {
      "id": 1509528,
      "name": "Poule 38"
    },
    {
      "id": 1509529,
      "name": "Poule 39"
    },
    {
      "id": 1509497,
      "name": "Poule 4"
    },
    {
      "id": 1509530,
      "name": "Poule 40"
    },
    {
      "id": 1509490,
      "name": "Poule 41"
    },
    {
      "id": 1509491,
      "name": "Poule 42"
    },
    {
      "id": 1509492,
      "name": "Poule 43"
    },
    {
      "id": 1509493,
      "name": "Poule 44"
    },
    {
      "id": 1509494,
      "name": "Poule 45"
    },
    {
      "id": 1509498,
      "name": "Poule 5"
    },
    {
      "id": 1509499,
      "name": "Poule 6"
    },
    {
      "id": 1509500,
      "name": "Poule 7"
    },
    {
      "id": 1509501,
      "name": "Poule 8"
    },
    {
      "id": 1509502,
      "name": "Poule 9"
    }
  ]
}
