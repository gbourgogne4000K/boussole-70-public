"""Le verdict d'un import, rendu par UNE seule fonction.

Chaque contrôle décide lui-même, selon son seuil, si son constat est « bloquant » ou « attention »
. Le verdict ne fait qu'agréger : il n'y a pas d'autre endroit où l'on décide
d'accepter ou de refuser une extraction.
"""

BLOQUANT = "bloquant"
ATTENTION = "attention"
RAS = "ok"

REFUSE = "refuse"
ACCEPTE_AVEC_RESERVES = "accepte_avec_reserves"
ACCEPTE = "accepte"


def verdict(constats):
    """Un seul constat bloquant suffit à refuser toute l'extraction (tout ou rien).
    Sans bloquant, des constats « attention » donnent une acceptation avec réserves."""
    gravites = {c["gravite"] for c in constats}
    if BLOQUANT in gravites:
        return REFUSE
    if ATTENTION in gravites:
        return ACCEPTE_AVEC_RESERVES
    return ACCEPTE
