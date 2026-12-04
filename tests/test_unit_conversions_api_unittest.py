"""Unit Converter in one field (approved mock color-converter, Unit Converter rule, 2026-12-04)."""

import math

import pytest
from fastapi.testclient import TestClient

import app as officekit_app
from officekit.engines.engine_units import UnitConverterEngine


client = TestClient(officekit_app.app)


def rows(result):
    return {row["unit"]: row["value"] for row in result["results"]}


@pytest.mark.parametrize(
    ("query", "category", "unit", "symbol"),
    [
        ("5 km", "length", "kilometer", "km"),
        ("5km", "length", "kilometer", "km"),
        ("5 kilometres", "length", "kilometer", "km"),
        ("10 feet", "length", "foot", "ft"),
        ("2 inches", "length", "inch", "in"),
        ("1,000 meters", "length", "meter", "m"),
        ("72°F", "temperature", "fahrenheit", "°F"),
        ("72 F", "temperature", "fahrenheit", "°F"),
        ("72 deg F", "temperature", "fahrenheit", "°F"),
        ("-40 c", "temperature", "celsius", "°C"),
        ("21℃", "temperature", "celsius", "°C"),
        ("300 kelvin", "temperature", "kelvin", "K"),
        ("3.5 GB", "digital_storage", "GB", "GB"),
        ("3.5 Gb", "digital_storage", "Gb", "Gb"),
        ("3.5 gb", "digital_storage", "GB", "GB"),
        ("8 b", "digital_storage", "bit", "b"),
        ("8 B", "digital_storage", "byte", "B"),
        ("60 mph", "speed", "mile_per_hour", "mph"),
        ("90 degrees", "angle", "degree", "°"),
        ("2 square feet", "area", "square_foot", "ft2"),
        ("5 lb", "mass", "pound", "lb"),
        ("1 h", "time", "hour", "h"),
        ("12 px", "typography", "pixel", "px"),
        ("1e3 W", "power", "watt", "w"),
    ],
)
def test_the_unit_is_detected_from_symbols_words_plurals_and_spellings(query, category, unit, symbol):
    result = UnitConverterEngine.convert_all(query)
    assert (result["category"], result["unit"], result["symbol"]) == (category, unit, symbol)


def test_every_related_unit_is_listed_once_without_the_source():
    result = UnitConverterEngine.convert_all("5 km")
    values = rows(result)
    assert result["value"] == 5
    assert result["category_label"] == "Length"
    assert "kilometer" not in values
    assert values["meter"] == 5000
    assert math.isclose(values["mile"], 3.106855961, rel_tol=1e-9)
    assert math.isclose(values["foot"], 16404.199475, rel_tol=1e-9)
    expected = {option["id"] for option in UnitConverterEngine.catalog()["categories"][0]["units"]} - {"kilometer"}
    assert set(values) == expected
    symbols = [row["symbol"] for row in result["results"]]
    assert len(symbols) == len(set(symbols))


def test_temperature_converts_with_offsets_and_rejects_below_absolute_zero():
    values = rows(UnitConverterEngine.convert_all("72°F"))
    assert math.isclose(values["celsius"], 22.2222222222, rel_tol=1e-9)
    assert math.isclose(values["kelvin"], 295.3722222222, rel_tol=1e-9)
    assert rows(UnitConverterEngine.convert_all("-40 c"))["fahrenheit"] == -40
    with pytest.raises(ValueError, match="below absolute zero. The lowest is 0 K."):
        UnitConverterEngine.convert_all("-500 K")
    with pytest.raises(ValueError, match="The lowest is −459.67 °F."):
        UnitConverterEngine.convert_all("-460 F")
    assert rows(UnitConverterEngine.convert_all("0 K"))["celsius"] == -273.15


@pytest.mark.parametrize(
    ("query", "message"),
    [
        ("", "Type a number and a unit"),
        ("   ", "Type a number and a unit"),
        ("km", "Start with a number"),
        ("5", "Add a unit after the number"),
        ("5 furlongs", '"furlongs" isn\'t a unit this converter knows.'),
        ("5 " + "x" * 70, "Keep it under 64 characters"),
        ("1e200 m", "within the supported range"),
    ],
)
def test_invalid_input_says_what_is_wrong(query, message):
    with pytest.raises(ValueError, match=message.replace("(", r"\(")):
        UnitConverterEngine.convert_all(query)


def test_the_route_returns_the_typed_list_and_plain_422_messages():
    response = client.post("/api/units/conversions", json={"query": "5 km"})
    assert response.status_code == 200
    payload = response.json()
    assert set(payload) == {"value", "category", "category_label", "unit", "unit_label", "symbol", "results"}
    assert payload["category"] == "length"
    assert all(set(row) == {"unit", "label", "symbol", "value"} for row in payload["results"])

    bad = client.post("/api/units/conversions", json={"query": "5 furlongs"})
    assert bad.status_code == 422
    assert bad.json()["detail"] == '"furlongs" isn\'t a unit this converter knows.'
    assert client.post("/api/units/conversions", json={"query": 5}).status_code == 422
    assert client.post("/api/units/conversions", json={"query": "5 km", "extra": 1}).status_code == 422
    assert client.post("/api/units/conversions", json={"query": "x" * 65}).status_code == 422
