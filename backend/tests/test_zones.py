import pytest

from app.core.zones import clean_pincode, normalise_zone_code, zone_for_location, zone_for_pincode
from app.models.base import Zone


@pytest.mark.parametrize(
    "pin,zone",
    [
        ("360003", Zone.LOCAL),  # Rajkot origin
        ("360005", Zone.LOCAL),
        ("360311", Zone.REGIONAL),  # Gondal (Rajkot district outskirts, 3603) -> rest of Gujarat
        ("395003", Zone.REGIONAL),  # Surat
        ("390001", Zone.REGIONAL),  # Vadodara
        ("380001", Zone.METRO),  # Ahmedabad
        ("382424", Zone.METRO),  # Gandhinagar belt
        ("110001", Zone.METRO),  # Delhi
        ("122001", Zone.METRO),  # Gurugram
        ("201301", Zone.METRO),  # Noida
        ("400001", Zone.METRO),  # Mumbai
        ("411001", Zone.METRO),  # Pune
        ("600001", Zone.METRO),  # Chennai
        ("700001", Zone.METRO),  # Kolkata
        ("560001", Zone.METRO),  # Bengaluru
        ("500001", Zone.METRO),  # Hyderabad
        ("302001", Zone.ROI),  # Jaipur
        ("452001", Zone.ROI),  # Indore
        ("226001", Zone.ROI),  # Lucknow
        ("682001", Zone.ROI),  # Kochi
        ("781001", Zone.SPECIAL),  # Guwahati
        ("793001", Zone.SPECIAL),  # Shillong
        ("737101", Zone.SPECIAL),  # Gangtok
        ("190001", Zone.SPECIAL),  # Srinagar
        ("194101", Zone.SPECIAL),  # Leh
        ("171001", Zone.SPECIAL),  # Shimla
        ("744101", Zone.SPECIAL),  # Port Blair
        ("682555", Zone.SPECIAL),  # Lakshadweep
    ],
)
def test_zone_for_pincode(pin, zone):
    assert zone_for_pincode(pin) == zone


def test_clean_pincode_handles_messy_values():
    assert clean_pincode(360003) == "360003"
    assert clean_pincode(360003.0) == "360003"
    assert clean_pincode("PIN: 360 003") == "360003"
    assert clean_pincode("abc") is None
    assert clean_pincode(None) is None
    assert clean_pincode("012345") is None


def test_zone_fallback_to_city_and_state():
    assert zone_for_location(None, "Gujarat", None) == Zone.REGIONAL
    assert zone_for_location(None, "Maharashtra", "Mumbai") == Zone.METRO
    assert zone_for_location(None, "Maharashtra", "Nagpur") == Zone.ROI
    assert zone_for_location(None, "Assam", None) == Zone.SPECIAL
    assert zone_for_location("bad", None, "Rajkot") == Zone.LOCAL
    assert zone_for_location(None, None, None) is None


def test_normalise_zone_code_defaults_and_courier_map():
    assert normalise_zone_code("Zone B") == Zone.REGIONAL
    assert normalise_zone_code("ROI") == Zone.ROI
    assert normalise_zone_code("metro") == Zone.METRO
    assert normalise_zone_code("E") == Zone.SPECIAL
    assert normalise_zone_code("Z1", {"Z1": "LOCAL", "Z2": "METRO"}) == Zone.LOCAL
    assert normalise_zone_code("z2", {"Z1": "LOCAL", "Z2": "METRO"}) == Zone.METRO  # case-insensitive
    assert normalise_zone_code("??") is None
    assert normalise_zone_code(None) is None
