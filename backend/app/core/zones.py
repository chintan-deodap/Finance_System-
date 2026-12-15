"""Zone mapping from origin Rajkot (360003), prefix-based, no network lookup.

Canonical zones: LOCAL, REGIONAL, METRO, ROI, SPECIAL.

Priority of rules (first hit wins):
  1. LOCAL    - Rajkot city pincode prefixes (3600xx, 3601xx, 3600-3602 range + a few known 36002x)
  2. SPECIAL  - NE states, Assam, J&K, Ladakh, HP, Sikkim, Andaman & Nicobar, Lakshadweep
  3. METRO    - Delhi NCR, Mumbai, Pune, Chennai, Kolkata, Bengaluru, Hyderabad, Ahmedabad
  4. REGIONAL - rest of Gujarat (prefixes 36, 38, 39)   [Ahmedabad 380/382 is METRO by rule 3]
  5. ROI      - everything else that is a valid 6-digit Indian pincode
"""
from __future__ import annotations

import re
from typing import Final

from app.models.base import Zone

ORIGIN_PINCODE: Final = "360003"

# --- LOCAL: Rajkot city. Rajkot district pincodes run 360001-360024 (city) and 3600xx/3601xx (district towns).
# We treat 36000x-36002x as city, plus the whole 3600 prefix as local by default (district delivery is
# usually local-zone for all major couriers). Adjust via LOCAL_PREFIXES if a courier differs.
LOCAL_PREFIXES: Final[tuple[str, ...]] = ("3600", "36010", "36011")

# --- SPECIAL (prefix -> state label, used for reporting)
SPECIAL_PREFIXES: Final[dict[str, str]] = {
    # Jammu & Kashmir + Ladakh: 18x, 19x
    "18": "Jammu & Kashmir",
    "19": "Jammu & Kashmir / Ladakh",
    # Himachal Pradesh: 17x
    "17": "Himachal Pradesh",
    # North East: 78x Assam, 79x Arunachal/Nagaland/Manipur/Mizoram/Tripura/Meghalaya, 737 Sikkim
    "78": "Assam",
    "79": "North East",
    "737": "Sikkim",
    # Andaman & Nicobar: 744 ; Lakshadweep: 682 55x (682551-682559)
    "744": "Andaman & Nicobar",
    "68255": "Lakshadweep",
}

# --- METRO prefixes (city clusters)
METRO_PREFIXES: Final[dict[str, str]] = {
    # Delhi NCR
    "110": "Delhi", "1200": "Gurugram", "1220": "Gurugram", "1210": "Faridabad", "2013": "Noida", "2010": "Ghaziabad", "2011": "Ghaziabad",
    "20130": "Noida", "20131": "Greater Noida", "20100": "Ghaziabad",
    # Mumbai (incl. Navi Mumbai, Thane)
    "400": "Mumbai", "4006": "Navi Mumbai", "4007": "Navi Mumbai", "4210": "Thane", "4012": "Thane",
    # Pune
    "411": "Pune", "4120": "Pune", "4121": "Pune",
    # Chennai
    "600": "Chennai", "6031": "Chennai", "6032": "Chennai",
    # Kolkata
    "700": "Kolkata", "7111": "Howrah",
    # Bengaluru
    "560": "Bengaluru", "5621": "Bengaluru", "5620": "Bengaluru",
    # Hyderabad (incl. Secunderabad, Cyberabad)
    "500": "Hyderabad", "5010": "Hyderabad", "5015": "Hyderabad",
    # Ahmedabad (incl. Gandhinagar belt 382)
    "380": "Ahmedabad", "382": "Ahmedabad",
}

REGIONAL_PREFIXES: Final[tuple[str, ...]] = ("36", "38", "39")

# State-name fallbacks when no pincode is available (lowercased substrings)
STATE_ZONE: Final[dict[str, Zone]] = {
    "gujarat": Zone.REGIONAL,
    "assam": Zone.SPECIAL, "arunachal": Zone.SPECIAL, "nagaland": Zone.SPECIAL, "manipur": Zone.SPECIAL,
    "mizoram": Zone.SPECIAL, "tripura": Zone.SPECIAL, "meghalaya": Zone.SPECIAL, "sikkim": Zone.SPECIAL,
    "jammu": Zone.SPECIAL, "kashmir": Zone.SPECIAL, "ladakh": Zone.SPECIAL, "himachal": Zone.SPECIAL,
    "andaman": Zone.SPECIAL, "lakshadweep": Zone.SPECIAL,
    "delhi": Zone.METRO, "new delhi": Zone.METRO,
}
CITY_ZONE: Final[dict[str, Zone]] = {
    "rajkot": Zone.LOCAL,
    "delhi": Zone.METRO, "new delhi": Zone.METRO, "gurgaon": Zone.METRO, "gurugram": Zone.METRO, "noida": Zone.METRO, "ghaziabad": Zone.METRO, "faridabad": Zone.METRO,
    "mumbai": Zone.METRO, "navi mumbai": Zone.METRO, "thane": Zone.METRO, "pune": Zone.METRO, "chennai": Zone.METRO,
    "kolkata": Zone.METRO, "bengaluru": Zone.METRO, "bangalore": Zone.METRO, "hyderabad": Zone.METRO, "secunderabad": Zone.METRO,
    "ahmedabad": Zone.METRO, "gandhinagar": Zone.METRO,
    # Gujarat towns (REGIONAL) - used when an invoice gives a city but no pincode (Shree Maruti)
    **{c: Zone.REGIONAL for c in (
        "surat", "vadodara", "baroda", "jamnagar", "bhavnagar", "junagadh", "morbi", "bharuch", "anand", "mehsana", "bhuj", "gandhidham",
        "anjar", "navsari", "vapi", "ankleshwar", "nadiad", "porbandar", "gondal", "amreli", "surendranagar", "botad", "veraval", "palanpur",
        "godhra", "himmatnagar", "himatnagar", "dahod", "patan", "choryasi", "kalol", "valsad", "dwarka", "jetpur", "upleta", "wankaner",
        "dhoraji", "keshod", "mangrol", "savarkundla", "mahuva", "bardoli", "deesa", "visnagar", "unjha", "sidhpur", "modasa", "halol",
        "dakor", "khambhat", "petlad", "borsad", "karamsad", "vallabh vidyanagar", "umbergaon", "dhrangadhra", "limbdi", "chotila",
        "bhachau", "mundra", "mandvi", "nakhatrana", "rapar", "khambhalia", "okha", "talaja", "palitana", "sihor", "gariadhar",
        "rajula", "babra", "lathi", "kodinar", "talala", "visavadar", "manavadar", "vanthali", "kutiyana", "ranavav",
    )},
}

_PIN_RE = re.compile(r"\d{6}")


def clean_pincode(value: object) -> str | None:
    """Extract a 6-digit Indian pincode from messy input (ints, floats like 360003.0, 'PIN: 360 003')."""
    if value is None:
        return None
    s = str(value).strip()
    if s.endswith(".0"):
        s = s[:-2]
    s = re.sub(r"\s+", "", s)
    m = _PIN_RE.search(s)
    if not m:
        return None
    pin = m.group(0)
    if pin[0] in ("0", "9"):  # Indian civil pincodes start 1-8 (9 = army postal)
        return None
    return pin


def _starts_with_any(pin: str, prefixes) -> str | None:
    best = None
    for p in prefixes:
        if pin.startswith(p) and (best is None or len(p) > len(best)):
            best = p
    return best


def zone_for_pincode(pincode: object) -> Zone | None:
    """Map a destination pincode to a canonical zone. None if the pincode is unusable."""
    pin = clean_pincode(pincode)
    if pin is None:
        return None
    if _starts_with_any(pin, LOCAL_PREFIXES):
        return Zone.LOCAL
    if _starts_with_any(pin, tuple(SPECIAL_PREFIXES)):
        return Zone.SPECIAL
    if _starts_with_any(pin, tuple(METRO_PREFIXES)):
        return Zone.METRO
    if _starts_with_any(pin, REGIONAL_PREFIXES):
        return Zone.REGIONAL
    return Zone.ROI


def zone_for_location(pincode: object = None, state: str | None = None, city: str | None = None) -> Zone | None:
    """Pincode first; fall back to city, then state names; None if nothing usable."""
    z = zone_for_pincode(pincode)
    if z is not None:
        return z
    if city:
        c = city.strip().lower()
        for key, zone in CITY_ZONE.items():
            if key in c:
                return zone
    if state:
        s = state.strip().lower()
        for key, zone in STATE_ZONE.items():
            if key in s:
                return zone
        return Zone.ROI  # a named Indian state that isn't Gujarat/special/Delhi
    return None


# Default courier-code -> canonical zone synonyms (per-courier overrides live in Courier.unit_config["zone_map"])
DEFAULT_ZONE_SYNONYMS: Final[dict[str, Zone]] = {
    "local": Zone.LOCAL, "intracity": Zone.LOCAL, "within city": Zone.LOCAL, "zone a": Zone.LOCAL, "a": Zone.LOCAL, "z-a": Zone.LOCAL,
    "regional": Zone.REGIONAL, "zonal": Zone.REGIONAL, "within zone": Zone.REGIONAL, "within state": Zone.REGIONAL, "intrastate": Zone.REGIONAL,
    "zone b": Zone.REGIONAL, "b": Zone.REGIONAL, "z-b": Zone.REGIONAL,
    "metro": Zone.METRO, "metro to metro": Zone.METRO, "zone c": Zone.METRO, "c": Zone.METRO, "z-c": Zone.METRO,
    "roi": Zone.ROI, "rest of india": Zone.ROI, "national": Zone.ROI, "zone d": Zone.ROI, "d": Zone.ROI, "z-d": Zone.ROI,
    "special": Zone.SPECIAL, "ne": Zone.SPECIAL, "north east": Zone.SPECIAL, "j&k": Zone.SPECIAL, "special zone": Zone.SPECIAL,
    "zone e": Zone.SPECIAL, "e": Zone.SPECIAL, "z-e": Zone.SPECIAL,
}


def normalise_zone_code(raw: object, courier_zone_map: dict[str, str] | None = None) -> Zone | None:
    """Map a courier's zone label ('B', 'Zone C', 'ROI', 'Metro') to canonical. Courier map wins over defaults."""
    if raw is None:
        return None
    key = str(raw).strip().lower()
    if not key or key in ("nan", "none", "-"):
        return None
    if courier_zone_map:
        for k, v in courier_zone_map.items():
            if k.strip().lower() == key:
                try:
                    return Zone(v.upper())
                except ValueError:
                    return None
    if key.upper() in Zone.__members__:
        return Zone[key.upper()]
    return DEFAULT_ZONE_SYNONYMS.get(key)
