use super::*;

fn city() -> City {
    City {
        name: "Berkeley, CA".into(),
        latitude: 37.871_593,
        longitude: -122.272_747,
        zone: "America/Los_Angeles".into(),
    }
}

#[test]
fn a_third_widget_takes_the_place_of_the_oldest_and_none_is_fine() {
    let mut chosen = Chosen::default();
    assert_eq!(chosen.shown, ["mac", "next"]);
    chosen.toggle("play");
    assert_eq!(chosen.shown, ["next", "play"]);
    chosen.toggle("evil");
    assert_eq!(chosen.shown, ["next", "play"]);
    chosen.toggle("next");
    chosen.toggle("play");
    assert!(chosen.shown.is_empty());
}

#[test]
fn choices_are_kept_and_a_damaged_file_starts_fresh() {
    let folder = std::env::temp_dir().join(format!("officekit-widgets-{}", uuid::Uuid::new_v4()));
    assert_eq!(load(&folder), Chosen::default());
    let chosen = Chosen {
        shown: vec!["weather".into()],
        city: city().checked(),
    };
    save(&folder, &chosen).unwrap();
    assert_eq!(load(&folder), chosen);
    let file = folder.join(FILE);
    for bad in ["", "[]", r#"{"shown":3}"#, r#"{"shown":[],"x":1}"#] {
        std::fs::write(&file, bad).unwrap();
        assert_eq!(load(&folder), Chosen::default(), "{bad}");
    }
    std::fs::write(&file, r#"{"shown":["mac","mac","evil","clip","disk"],"city":{"name":"X","latitude":91,"longitude":0,"zone":"UTC"}}"#).unwrap();
    assert_eq!(
        load(&folder),
        Chosen {
            shown: vec!["mac".into(), "clip".into()],
            city: None
        }
    );
    std::fs::write(&file, " ".repeat(5000)).unwrap();
    assert_eq!(load(&folder), Chosen::default());
    std::fs::remove_dir_all(&folder).unwrap();
}

#[test]
fn a_city_is_checked_and_its_position_rounded() {
    let good = city().checked().unwrap();
    assert_eq!((good.latitude, good.longitude), (37.87, -122.27));
    for bad in [
        City {
            name: " ".into(),
            ..city()
        },
        City {
            name: "a\nb".into(),
            ..city()
        },
        City {
            latitude: f64::NAN,
            ..city()
        },
        City {
            longitude: 200.0,
            ..city()
        },
        City {
            zone: "../x y".into(),
            ..city()
        },
        City {
            zone: String::new(),
            ..city()
        },
    ] {
        assert_eq!(bad.checked(), None);
    }
}

#[test]
fn this_mac_leaves_out_what_it_cannot_read() {
    let full = mac_card(
        &json!({"cpu_percent": 18.4, "memory_percent": 76.0, "storage_percent": 100.0, "battery": {"percent": 62, "mood": "charging"}}),
    );
    let texts: Vec<&str> = full["faces"]
        .as_array()
        .unwrap()
        .iter()
        .map(|face| face["text"].as_str().unwrap())
        .collect();
    assert_eq!(texts, ["18%", "76%", "100%", "62%"]);
    assert!(full["faces"][0]["svg"]
        .as_str()
        .unwrap()
        .starts_with("<svg "));
    assert_eq!(full["faces"][3]["mood"], "charging");
    let desktop = mac_card(&json!({"cpu_percent": 5.0, "memory_percent": null, "battery": null}));
    assert_eq!(desktop["faces"].as_array().unwrap().len(), 1);
    assert_eq!(mac_card(&Value::Null)["title"], "No readings right now");
}

#[test]
fn free_space_and_memory_say_how_much() {
    let metrics = json!({"disk": {"used_bytes": 219e9, "total_bytes": 500e9}, "storage_percent": 43.8, "memory_percent": 76.0, "memory": {"total_bytes": 18.0 * 1_073_741_824.0}});
    let disk = disk_card(&metrics, Some(20_000_000_000));
    assert_eq!(
        (&disk["title"], &disk["note"]),
        (&json!("281 GB free"), &json!("20 GB can be cleaned up"))
    );
    assert_eq!(disk_card(&metrics, Some(5))["note"], "of 500 GB");
    assert_eq!(disk_card(&json!({}), None)["title"], "No reading right now");
    let top = memory_card(
        &json!({"applications": [{"name": "Safari", "memory_bytes": 2.4 * 1_073_741_824.0}]}),
        &metrics,
    );
    assert_eq!(
        (&top["title"], &top["note"]),
        (&json!("Safari"), &json!("2.4 GB of 18 GB"))
    );
    assert_eq!(
        memory_card(&json!({"applications": []}), &metrics)["title"],
        "No reading right now"
    );
}

#[test]
fn the_next_event_says_when_and_joins_only_known_meeting_links() {
    let at = |start: u64, more: Value| {
        let mut event = json!({"title": "Design review", "start": start, "end": start + 2700, "at": "15:00", "until": "15:45", "day": {"month": "DEC", "day": "24"}});
        for (key, value) in more.as_object().unwrap() {
            event[key] = value.clone();
        }
        next_card(&json!({"status": "allowed", "event": event}), 1_000_000)
    };
    let soon = at(
        1_000_000 + 12 * 60,
        json!({"videoUrl": "https://zoom.us/j/1"}),
    );
    assert_eq!(
        (&soon["note"], &soon["action"]),
        (&json!("in 12 min · 45 min"), &json!("Join"))
    );
    assert_eq!(at(1_010_000, json!({}))["note"], "at 15:00 · 45 min");
    assert_eq!(
        at(1_080_000, json!({"tomorrow": true}))["note"],
        "tomorrow at 15:00 · 45 min"
    );
    assert_eq!(at(999_000, json!({}))["note"], "Now, until 15:45");
    let odd = at(
        1_000_600,
        json!({"videoUrl": "https://zoom.us.evil.example/j/1"}),
    );
    assert_eq!((&odd["action"], &odd["ref"]), (&json!(""), &Value::Null));
    let say = |status: &str| next_card(&json!({"status": status}), 0)["action"].clone();
    assert_eq!(
        [
            say("permission-needed"),
            say("denied"),
            say("error"),
            say("allowed")
        ],
        [json!("Allow"), json!("Open"), json!(""), json!("")]
    );
}

#[test]
fn only_music_and_spotify_are_ever_scripted() {
    assert_eq!(player_script("Finder", false), None);
    assert_eq!(player_script("Music\" to quit", true), None);
    assert!(player_script("Spotify", true)
        .unwrap()
        .contains("com.spotify.client"));
    let on = play_card("Music", "playing\nClair de Lune\nDebussy\n");
    assert_eq!(
        (&on["title"], &on["note"], &on["symbol"]),
        (
            &json!("Clair de Lune"),
            &json!("Debussy · Music"),
            &json!("pause.fill")
        )
    );
    assert_eq!(play_card("Spotify", "paused\nAd\n")["note"], "Spotify");
    for nothing in ["", "stopped", "playing", "odd\nx\ny"] {
        assert_eq!(
            play_card("Music", nothing)["title"],
            "Nothing playing",
            "{nothing}"
        );
    }
}

#[test]
fn the_last_copied_item_is_the_newest_not_the_first_pinned() {
    let clips = json!({"clips": [
        {"id": "p", "text_content": "old", "content_type": "text", "created_at": 10.0, "pinned": 1},
        {"id": "n", "text_content": "Invoice 2041\n total", "content_type": "text", "created_at": 880.0, "source_app": "Safari"}]});
    let card = clip_card(Some(&clips), 1000.0);
    assert_eq!(
        (&card["title"], &card["note"], &card["ref"]),
        (
            &json!("Invoice 2041 total"),
            &json!("From Safari, 2 min ago"),
            &json!("n")
        )
    );
    assert_eq!(
        clip_card(Some(&clips), 880.0 + 17_400.0)["note"],
        "From Safari, 4 h ago"
    );
    assert_eq!(
        clip_card(Some(&json!({"clips": []})), 0.0)["title"],
        "Nothing copied yet"
    );
    assert_eq!(clip_card(None, 0.0)["action"], "Turn on");
}

#[test]
fn breaks_and_recording_say_what_is_on() {
    let due = break_card(&Break::Due("break".into(), 18 * 60 - 5, 50 * 60));
    assert_eq!(
        (&due["title"], &due["note"]),
        (&json!("Stand up in 18 min"), &json!("Every 50 min"))
    );
    assert!((due["ring"].as_f64().unwrap() - 0.358).abs() < 0.01);
    assert_eq!(break_card(&Break::Off)["action"], "Turn on");
    assert_eq!(break_card(&Break::Paused)["title"], "Reminders are paused");
    assert_eq!(record_card(false)["action"], "Record");
    assert_eq!(record_card(true)["action"], "Stop");
}

#[test]
fn weather_is_off_without_a_city_and_shows_the_hours_from_now() {
    let off = weather_card(None, None);
    assert_eq!(
        (&off["action"], &off["ask"]),
        (&json!("Choose"), &json!("city"))
    );
    let entry = |time: &str, degrees: Value, code: &str| json!({"time": time, "data": {"instant": {"details": {"air_temperature": degrees}}, "next_1_hours": {"summary": {"symbol_code": code}}}});
    let forecast = json!({"properties": {"timeseries": [
        entry("2026-12-24T10:00:00Z", json!(9.0), "rain"),
        entry("2026-12-24T11:00:00Z", json!(11.2), "partlycloudy_night"),
        entry("bad", json!(1.0), "fog"),
        entry("2026-12-24T12:00:00Z", json!(900.0), "fog"),
        entry("2026-12-24T13:00:00Z", json!(12.0), "heavyrainandthunder"),
        {"time": "2026-12-24T14:00:00Z", "data": {}}]}});
    let now = 1_798_111_800; // 11:30
    let hours = forecast_hours(&forecast, now);
    assert_eq!(
        hours.iter().map(|hour| hour.1).collect::<Vec<_>>(),
        [11.2, 12.0]
    );
    let card = weather_card(Some(&city()), Some(&hours));
    assert_eq!(
        (&card["celsius"], &card["note"], &card["sky"]),
        (
            &json!(11.2),
            &json!("Berkeley, CA · Partly cloudy"),
            &json!("cloud.moon.fill")
        )
    );
    assert_eq!(card["hours"][0]["symbol"], "cloud.bolt.rain.fill");
    assert_eq!(
        weather_card(Some(&city()), None)["note"],
        "No forecast right now"
    );
    assert!(forecast_hours(&json!([]), 0).is_empty());
}

#[test]
fn home_reading_is_only_for_the_city_it_was_read_for() {
    let berkeley = city();
    let london = City {
        name: "London".into(),
        latitude: 51.5072,
        longitude: -0.1276,
        zone: "Europe/London".into(),
    };
    let entry = |code: &str| json!({"time": "2026-12-24T11:00:00Z", "data": {"instant": {"details": {"air_temperature": 21.6}}, "next_1_hours": {"summary": {"symbol_code": code}}}});
    let forecast = json!({"properties": {"timeseries": [entry("clearsky_day")]}});
    let hours = forecast_hours(&forecast, 1_798_111_800 - 3_600);
    let card = weather_card(Some(&berkeley), Some(&hours));

    let during = 1_798_111_800 - 3_600;
    // Read for Berkeley: shown for Berkeley, waiting once the chosen city is London.
    assert_eq!(home_reading(&card, &berkeley, during)["state"], "ready");
    assert_eq!(home_reading(&card, &london, during)["state"], "waiting");
    // No card yet, or a card with no temperature: waiting.
    assert_eq!(
        home_reading(&json!(null), &berkeley, during)["state"],
        "waiting"
    );
    let no_forecast = weather_card(Some(&berkeley), None);
    assert_eq!(
        home_reading(&no_forecast, &berkeley, during)["state"],
        "waiting"
    );
}

#[test]
fn a_forecast_hour_that_has_ended_is_waiting_not_shown() {
    let berkeley = city();
    let entry = json!({"time": "2026-12-24T11:00:00Z", "data": {"instant": {"details": {"air_temperature": 21.6}}, "next_1_hours": {"summary": {"symbol_code": "clearsky_day"}}}});
    let hours = forecast_hours(
        &json!({"properties": {"timeseries": [entry]}}),
        1_798_111_800 - 3_600,
    );
    let card = weather_card(Some(&berkeley), Some(&hours));
    // The forecast hour starts at 2026-12-24 11:00 UTC (1_798_110_000) and lasts an hour.
    let hour_ends = 1_798_110_000 + 3_600;
    // Shown during the hour; at its end, and after, it waits so Home asks for a fresh card.
    assert_eq!(
        home_reading(&card, &berkeley, hour_ends - 1)["state"],
        "ready"
    );
    assert_eq!(
        home_reading(&card, &berkeley, hour_ends)["state"],
        "waiting"
    );
    assert_eq!(
        home_reading(&card, &berkeley, hour_ends + 3_600)["state"],
        "waiting"
    );
}

#[test]
fn home_reading_carries_the_temperature_and_the_symbol() {
    let berkeley = city();
    let entry = |code: &str| json!({"time": "2026-12-24T11:00:00Z", "data": {"instant": {"details": {"air_temperature": -12.0}}, "next_1_hours": {"summary": {"symbol_code": code}}}});
    let forecast = json!({"properties": {"timeseries": [entry("snow")]}});
    let hours = forecast_hours(&forecast, 1_798_111_800 - 3_600);
    let card = weather_card(Some(&berkeley), Some(&hours));
    let reading = home_reading(&card, &berkeley, 1_798_111_800 - 3_600);
    assert_eq!(reading["celsius"], json!(-12.0));
    assert_eq!(reading["sky"], json!("cloud.snow.fill"));
}

#[test]
fn the_panel_and_home_carry_the_same_temperature_unit() {
    let chosen = Chosen::default();
    let berkeley = city();
    let entry = json!({"time": "2026-12-24T11:00:00Z", "data": {"instant": {"details": {"air_temperature": 25.0}}, "next_1_hours": {"summary": {"symbol_code": "clearsky_day"}}}});
    let hours = forecast_hours(
        &json!({"properties": {"timeseries": [entry]}}),
        1_798_111_800 - 3_600,
    );
    let card = weather_card(Some(&berkeley), Some(&hours));
    for fahrenheit in [true, false] {
        assert_eq!(panel(&chosen, fahrenheit)["fahrenheit"], json!(fahrenheit));
        let ready = home_answer(&card, &berkeley, 1_798_111_800 - 3_600, fahrenheit);
        assert_eq!(ready["state"], "ready");
        assert_eq!(
            ready["fahrenheit"],
            panel(&chosen, fahrenheit)["fahrenheit"],
            "Home and the widget agree"
        );
        assert_eq!(
            home_answer(&json!(null), &berkeley, 0, fahrenheit)["fahrenheit"],
            json!(fahrenheit),
            "waiting too"
        );
    }
    assert_eq!(panel(&chosen, false)["shown"], json!(["mac", "next"]));
}
