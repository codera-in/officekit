//! The launcher's widgets (owner approval, 2026-12-23): up to two small cards under the search field, and the page that
//! chooses them. This side reads what a card shows and runs its button; macos-launcher-widgets.swift draws it.
//! Only Weather uses the internet, and only once a city was chosen: macOS looks the city up, and its rounded position
//! goes to MET Norway. Nothing a card shows is logged or kept, apart from the chosen widgets and the city.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

/// Every widget, in the order the page lists them.
pub const WIDGETS: [(&str, &str); 9] = [
    ("mac", "This Mac"),
    ("next", "Next event"),
    ("play", "Now playing"),
    ("weather", "Weather"),
    ("clip", "Last copied"),
    ("break", "Next break"),
    ("disk", "Free space"),
    ("record", "Meeting notes"),
    ("memory", "Using the most memory"),
];
pub const MAX_SHOWN: usize = 2;
const FILE: &str = "launcher-widgets.json";
const MAX_FILE_BYTES: u64 = 4096;

fn name_of(id: &str) -> Option<&'static str> {
    WIDGETS
        .iter()
        .find(|(known, _)| *known == id)
        .map(|(_, name)| *name)
}
pub fn is_widget(id: &str) -> bool {
    name_of(id).is_some()
}

// ---------------------------------------------------------------------------------------------------------------------
// What was chosen
// ---------------------------------------------------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct City {
    pub name: String,
    pub latitude: f64,
    pub longitude: f64,
    /// The city's own time zone ("Europe/London"), for the hours on the card.
    pub zone: String,
}

impl City {
    /// The city the panel found, checked again here. About a kilometre is close enough for a forecast.
    pub fn checked(mut self) -> Option<Self> {
        self.name = self.name.trim().chars().take(60).collect();
        let zone_ok = !self.zone.is_empty()
            && self.zone.len() <= 64
            && self
                .zone
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"/_+-".contains(&b));
        if self.name.is_empty()
            || self.name.chars().any(char::is_control)
            || !zone_ok
            || !(-90.0..=90.0).contains(&self.latitude)
            || !(-180.0..=180.0).contains(&self.longitude)
        {
            return None;
        }
        self.latitude = (self.latitude * 100.0).round() / 100.0;
        self.longitude = (self.longitude * 100.0).round() / 100.0;
        Some(self)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Chosen {
    pub shown: Vec<String>,
    #[serde(default)]
    pub city: Option<City>,
}

impl Default for Chosen {
    fn default() -> Self {
        Self {
            shown: vec!["mac".into(), "next".into()],
            city: None,
        }
    }
}

impl Chosen {
    fn checked(self) -> Self {
        let mut shown: Vec<String> = Vec::new();
        for id in self.shown {
            if is_widget(&id) && !shown.contains(&id) && shown.len() < MAX_SHOWN {
                shown.push(id);
            }
        }
        Self {
            shown,
            city: self.city.and_then(City::checked),
        }
    }

    /// Takes a widget out, or puts it in; a third one takes the place of the one chosen longest ago.
    pub fn toggle(&mut self, id: &str) {
        if let Some(at) = self.shown.iter().position(|shown| shown == id) {
            self.shown.remove(at);
        } else if is_widget(id) {
            self.shown.push(id.to_string());
            if self.shown.len() > MAX_SHOWN {
                self.shown.remove(0);
            }
        }
    }
}

pub fn load(directory: &Path) -> Chosen {
    let path = directory.join(FILE);
    let small =
        std::fs::metadata(&path).is_ok_and(|meta| meta.is_file() && meta.len() <= MAX_FILE_BYTES);
    small
        .then(|| std::fs::read(&path).ok())
        .flatten()
        .and_then(|bytes| serde_json::from_slice::<Chosen>(&bytes).ok())
        .map(Chosen::checked)
        .unwrap_or_default()
}

pub fn save(directory: &Path, chosen: &Chosen) -> std::io::Result<()> {
    std::fs::create_dir_all(directory)?;
    let temporary = directory.join(format!("{FILE}.tmp"));
    std::fs::write(&temporary, serde_json::to_vec_pretty(chosen)?)?;
    std::fs::rename(&temporary, directory.join(FILE))
}

// ---------------------------------------------------------------------------------------------------------------------
// The cards. Each is made from what was read, so it can be tested without a Mac around it.
//   title, note   the two lines                 action   the words at the right edge
//   big           a large reading instead of a title      day      the calendar tile
//   faces         [{svg | battery+mood, text}]            symbol   a round button before the lines
//   ring          0 to 1                                  hours    [{at, symbol, celsius}]
//   ask           "city" when pressing it asks for a city; stay: the panel stays open
// ---------------------------------------------------------------------------------------------------------------------

fn card(id: &str, title: &str, note: &str, action: &str) -> Value {
    json!({
        "id": id,
        "name": name_of(id).unwrap_or(""),
        "title": title.trim().chars().take(120).collect::<String>(),
        "note": note.trim().chars().take(120).collect::<String>(),
        "action": action,
    })
}

/// The face of a reading, from the drawings the window makes (scripts/build-launcher-tools.mjs), in steps of five.
fn face(kind: &str, percent: f64) -> Option<Value> {
    let step = (percent.clamp(0.0, 100.0) / 5.0).floor() as usize;
    crate::global_clipboard::launcher_tool_list()["faces"][kind][step]
        .as_str()
        .map(|svg| json!({"svg": svg, "text": format!("{percent:.0}%")}))
}

fn gigabytes(bytes: f64) -> String {
    let gb = bytes / 1e9;
    if gb < 10.0 {
        format!("{gb:.1} GB")
    } else {
        format!("{gb:.0} GB")
    }
}

/// Memory is counted in the units its size is sold in.
fn memory_size(bytes: f64) -> String {
    let gb = bytes / 1_073_741_824.0;
    if gb < 1.0 {
        format!("{:.0} MB", bytes / 1_048_576.0)
    } else if gb < 10.0 {
        format!("{gb:.1} GB")
    } else {
        format!("{gb:.0} GB")
    }
}

pub fn mac_card(metrics: &Value) -> Value {
    let mut value = card("mac", "", "", "");
    let mut faces: Vec<Value> = [
        ("cpu", "cpu_percent"),
        ("ram", "memory_percent"),
        ("ssd", "storage_percent"),
    ]
    .iter()
    .filter_map(|(kind, field)| face(kind, metrics[*field].as_f64()?))
    .collect();
    if let Some(percent) = metrics["battery"]["percent"].as_f64() {
        faces.push(json!({"battery": percent, "mood": metrics["battery"]["mood"].as_str().unwrap_or("battery"), "text": format!("{percent:.0}%")}));
    }
    if faces.is_empty() {
        value["title"] = json!("No readings right now");
    }
    value["faces"] = json!(faces);
    value
}

pub fn disk_card(metrics: &Value, reclaimable: Option<u64>) -> Value {
    let (used, total) = (
        metrics["disk"]["used_bytes"].as_f64(),
        metrics["disk"]["total_bytes"].as_f64(),
    );
    let (Some(used), Some(total)) = (used, total.filter(|total| *total > 0.0)) else {
        return card("disk", "No reading right now", "", "");
    };
    let note = match reclaimable.filter(|bytes| *bytes >= 1_000_000_000) {
        Some(bytes) => format!("{} can be cleaned up", gigabytes(bytes as f64)),
        None => format!("of {}", gigabytes(total)),
    };
    let mut value = card(
        "disk",
        &format!("{} free", gigabytes((total - used).max(0.0))),
        &note,
        "",
    );
    if let Some(mut face) = face(
        "ssd",
        metrics["storage_percent"]
            .as_f64()
            .unwrap_or(used / total * 100.0),
    ) {
        face["text"] = json!("");
        value["faces"] = json!([face]);
    }
    value
}

pub fn memory_card(processes: &Value, metrics: &Value) -> Value {
    let top = &processes["applications"][0];
    let (Some(name), Some(bytes)) = (top["name"].as_str(), top["memory_bytes"].as_f64()) else {
        return card("memory", "No reading right now", "", "");
    };
    let note = match metrics["memory"]["total_bytes"].as_f64() {
        Some(total) => format!("{} of {}", memory_size(bytes), memory_size(total)),
        None => memory_size(bytes),
    };
    let mut value = card("memory", name, &note, "");
    if let Some(mut face) = metrics["memory_percent"]
        .as_f64()
        .and_then(|percent| face("ram", percent))
    {
        face["text"] = json!("");
        value["faces"] = json!([face]);
    }
    value
}

fn minutes(seconds: u64) -> String {
    let minutes = seconds.div_ceil(60).max(1);
    match (minutes / 60, minutes % 60) {
        (0, m) => format!("{m} min"),
        (h, 0) => format!("{h} h"),
        (h, m) => format!("{h} h {m} min"),
    }
}

/// `answer` is officekit_calendar_next: the calendar's permission and the event that is on or starts next.
pub fn next_card(answer: &Value, now: u64) -> Value {
    let day = answer["today"].clone();
    match answer["status"].as_str().unwrap_or("error") {
        "allowed" => {}
        "permission-needed" | "requesting" => {
            return card("next", "See your next event", "Stays on this Mac", "Allow")
        }
        "denied" => {
            return card(
                "next",
                "Calendar is not allowed",
                "Turn it on in System Settings",
                "Open",
            )
        }
        _ => return card("next", "Calendar can’t be read", "", ""),
    }
    let event = &answer["event"];
    let (Some(title), Some(start)) = (event["title"].as_str(), event["start"].as_u64()) else {
        let mut value = card(
            "next",
            "Nothing coming up",
            "Today and tomorrow are free",
            "",
        );
        value["day"] = day;
        return value;
    };
    let end = event["end"].as_u64().filter(|end| *end > start);
    let at = event["at"].as_str().unwrap_or("");
    let length = end.map(|end| minutes(end - start));
    let note = if start <= now {
        event["until"]
            .as_str()
            .map_or("Now".to_string(), |until| format!("Now, until {until}"))
    } else {
        let when = if start - now <= 3600 {
            format!("in {}", minutes(start - now))
        } else if event["tomorrow"] == true {
            format!("tomorrow at {at}")
        } else {
            format!("at {at}")
        };
        match length {
            Some(length) => format!("{when} · {length}"),
            None => when,
        }
    };
    let link = event["videoUrl"]
        .as_str()
        .filter(|url| crate::meeting_calendar::meeting_link_allowed(url));
    let mut value = card(
        "next",
        title,
        &note,
        if link.is_some() { "Join" } else { "" },
    );
    value["day"] = event["day"].clone();
    value["ref"] = json!(link);
    value
}

/// `player` is "Music" or "Spotify"; `answer` is its state, the track and the artist, one per line.
pub fn play_card(player: &str, answer: &str) -> Value {
    let mut lines = answer.lines().map(str::trim);
    let state = lines.next().unwrap_or("");
    let (track, artist) = (lines.next().unwrap_or(""), lines.next().unwrap_or(""));
    if track.is_empty() || !matches!(state, "playing" | "paused") {
        return nothing_playing();
    }
    let note = if artist.is_empty() {
        player.to_string()
    } else {
        format!("{artist} · {player}")
    };
    let mut value = card("play", track, &note, "");
    value["symbol"] = json!(if state == "playing" {
        "pause.fill"
    } else {
        "play.fill"
    });
    value["playing"] = json!(state == "playing");
    value["stay"] = json!(true);
    value["ref"] = json!(player);
    value
}
fn nothing_playing() -> Value {
    card("play", "Nothing playing", "Shows Music and Spotify", "")
}

pub fn clip_card(history: Option<&Value>, now: f64) -> Value {
    let Some(history) = history else {
        return card("clip", "Clipboard history is off", "", "Turn on");
    };
    let newest = history["clips"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|clip| clip["id"].is_string())
        .max_by(|a, b| {
            let at = |clip: &Value| clip["created_at"].as_f64().unwrap_or(0.0);
            at(a).total_cmp(&at(b))
        });
    let Some(clip) = newest else {
        return card("clip", "Nothing copied yet", "", "");
    };
    let image = clip["content_type"] == "image" || clip["has_image"].as_i64() == Some(1);
    let kind = if image { "image" } else { "text" };
    let seconds = (now - clip["created_at"].as_f64().unwrap_or(now)).max(0.0) as u64;
    let ago = match seconds {
        0..=59 => "just now".to_string(),
        60..=3_599 => format!("{} min ago", seconds / 60),
        3_600..=86_399 => format!("{} h ago", seconds / 3_600),
        _ => format!("{} d ago", seconds / 86_400),
    };
    let note = match clip["source_app"].as_str().filter(|app| !app.is_empty()) {
        Some(app) => format!("From {app}, {ago}"),
        None => format!("Copied {ago}"),
    };
    let title =
        crate::global_clipboard::clip_title(clip["text_content"].as_str().unwrap_or(""), kind);
    let mut value = card("clip", &title, &note, "Paste");
    value["ref"] = clip["id"].clone();
    value["image"] = json!(image);
    value
}

/// The reminder that is due next: its kind, the seconds left and the seconds between two of them.
pub enum Break {
    Off,
    Paused,
    Due(String, u64, u64),
}
pub fn break_card(state: &Break) -> Value {
    match state {
        Break::Off => card(
            "break",
            "Reminders are off",
            "Rest your eyes, move, drink water",
            "Turn on",
        ),
        Break::Paused => card("break", "Reminders are paused", "", "Open"),
        Break::Due(kind, left, every) => {
            let what = match kind.as_str() {
                "eyes" => "Rest your eyes",
                "water" => "Have some water",
                _ => "Stand up",
            };
            let mut value = card(
                "break",
                &format!("{what} in {}", minutes(*left)),
                &format!("Every {}", minutes(*every)),
                "",
            );
            value["ring"] = json!((*left as f64 / (*every).max(1) as f64).clamp(0.0, 1.0));
            value
        }
    }
}

pub fn record_card(recording: bool) -> Value {
    if recording {
        card(
            "record",
            "Recording a meeting",
            "Notes are written when you stop",
            "Stop",
        )
    } else {
        card(
            "record",
            "Record a meeting",
            "Notes are written on this Mac",
            "Record",
        )
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Weather: MET Norway's forecast (CC BY 4.0, named on the card). Its terms ask for a named client, positions with few
// decimals, and no new request before the last answer expires.
// ---------------------------------------------------------------------------------------------------------------------

const WEATHER_AGENT: &str = concat!("mac-launcher-widget/", env!("CARGO_PKG_VERSION"));
const WEATHER_KEEP: Duration = Duration::from_secs(60 * 60);
const WEATHER_RETRY: Duration = Duration::from_secs(5 * 60);
const WEATHER_LIMIT: u64 = 1024 * 1024;

fn sky(code: &str) -> (&'static str, &'static str) {
    let night = code.ends_with("_night");
    let has = |word: &str| code.contains(word);
    if has("thunder") {
        ("Thunder", "cloud.bolt.rain.fill")
    } else if has("sleet") {
        ("Sleet", "cloud.sleet.fill")
    } else if has("snow") {
        ("Snow", "cloud.snow.fill")
    } else if has("heavyrain") {
        ("Heavy rain", "cloud.heavyrain.fill")
    } else if has("lightrain") {
        ("Light rain", "cloud.drizzle.fill")
    } else if has("rain") {
        ("Rain", "cloud.rain.fill")
    } else if has("fog") {
        ("Fog", "cloud.fog.fill")
    } else if has("partlycloudy") || has("fair") {
        (
            "Partly cloudy",
            if night {
                "cloud.moon.fill"
            } else {
                "cloud.sun.fill"
            },
        )
    } else if has("clearsky") {
        (
            "Clear",
            if night {
                "moon.stars.fill"
            } else {
                "sun.max.fill"
            },
        )
    } else {
        ("Cloudy", "cloud.fill")
    }
}

/// The hours from now on, out of a forecast: [(seconds since 1970, degrees Celsius, symbol code)].
pub fn forecast_hours(forecast: &Value, now: u64) -> Vec<(u64, f64, String)> {
    forecast["properties"]["timeseries"]
        .as_array()
        .into_iter()
        .flatten()
        .take(72)
        .filter_map(|entry| {
            let at = chrono::DateTime::parse_from_rfc3339(entry["time"].as_str()?)
                .ok()?
                .timestamp();
            let data = &entry["data"];
            let degrees = data["instant"]["details"]["air_temperature"]
                .as_f64()
                .filter(|degrees| (-100.0..=70.0).contains(degrees))?;
            let code = data["next_1_hours"]["summary"]["symbol_code"]
                .as_str()?
                .chars()
                .take(48)
                .collect();
            Some((u64::try_from(at).ok()?, degrees, code))
        })
        // The entry an hour starts with covers that whole hour.
        .filter(|(at, _, _)| at + 3600 > now)
        .collect()
}

pub fn weather_card(city: Option<&City>, hours: Option<&[(u64, f64, String)]>) -> Value {
    let Some(city) = city else {
        let mut value = card(
            "weather",
            "Weather is off",
            "Choose a city to turn it on",
            "Choose",
        );
        value["ask"] = json!("city");
        return value;
    };
    let mut value = match hours.and_then(|hours| hours.first()) {
        Some((at, degrees, code)) => {
            let mut value = card(
                "weather",
                "",
                &format!("{} · {}", city.name, sky(code).0),
                "",
            );
            value["celsius"] = json!(degrees);
            // The card's forecast hour ends here; after it the reading waits for a fresh card.
            value["valid_until"] = json!(at + 3600);
            value["zone"] = json!(city.zone);
            value["hours"] = json!(hours
                .into_iter()
                .flatten()
                .skip(1)
                .step_by(2)
                .take(3)
                .map(|(at, degrees, code)| json!({"at": at, "celsius": degrees, "symbol": sky(code).1}))
                .collect::<Vec<_>>());
            value["sky"] = json!(sky(code).1);
            value
        }
        None => card("weather", &city.name, "No forecast right now", ""),
    };
    value["ask"] = json!("city");
    // The city a card was read for, so a reading kept from an earlier city is not shown for a new one.
    value["latitude"] = json!(city.latitude);
    value["longitude"] = json!(city.longitude);
    value
}

/// The Home's reading for the chosen city: the last card, but only when it was read for that same place and its
/// forecast hour has not ended. Anything else (no card, another city, an expired hour, no temperature yet) is
/// "waiting", which makes Home ask again.
pub fn home_reading(card: &Value, city: &City, now: u64) -> Value {
    let same_place = card["latitude"].as_f64() == Some(city.latitude)
        && card["longitude"].as_f64() == Some(city.longitude);
    let current = card["valid_until"]
        .as_u64()
        .is_some_and(|until| now < until);
    match (card["celsius"].as_f64(), card["sky"].as_str()) {
        (Some(celsius), Some(sky)) if same_place && current => {
            json!({"state": "ready", "celsius": celsius, "sky": sky})
        }
        _ => json!({"state": "waiting"}),
    }
}

/// What the Home opening shows beside its label: the condition symbol and the temperature the Weather widget last
/// read. It starts a background refresh each time, which the widget's own hourly cache keeps cheap, and says
/// "waiting" until the first card exists.
pub fn home_weather_for(app: &tauri::AppHandle, city: Option<City>) -> Value {
    let Some(city) = city else {
        return json!({"state": "off"});
    };
    let answer = home_answer(
        &last("weather"),
        &city,
        now(),
        crate::app_settings::fahrenheit(app),
    );
    refresh(app, vec!["weather".to_string()], Some(city));
    answer
}

/// Home's reading with the unit the widget is given (`panel`), so Home and the widget agree.
pub fn home_answer(card: &Value, city: &City, now: u64, fahrenheit: bool) -> Value {
    let mut answer = home_reading(card, city, now);
    answer["fahrenheit"] = json!(fahrenheit);
    answer
}

/// The Home opening's weather, read from the Weather widget's city and last card.
#[tauri::command]
pub fn home_weather(app: tauri::AppHandle) -> Value {
    use tauri::Manager as _;
    let city = app
        .path()
        .app_data_dir()
        .ok()
        .and_then(|folder| load(&folder).city);
    home_weather_for(&app, city)
}

struct Forecast {
    city: City,
    hours: Vec<(u64, f64, String)>,
    next_try: Instant,
}
static FORECAST: Mutex<Option<Forecast>> = Mutex::new(None);

fn fetch_forecast(city: &City) -> Option<Value> {
    let agent = ureq::Agent::new_with_config(
        ureq::config::Config::builder()
            .https_only(true)
            .max_redirects(0)
            .timeout_global(Some(Duration::from_secs(8)))
            .user_agent(WEATHER_AGENT)
            .build(),
    );
    agent
        .get("https://api.met.no/weatherapi/locationforecast/2.0/compact")
        .query("lat", format!("{:.2}", city.latitude))
        .query("lon", format!("{:.2}", city.longitude))
        .call()
        .ok()?
        .into_body()
        .with_config()
        .limit(WEATHER_LIMIT)
        .read_json()
        .ok()
}

/// The hours for this city, asked for at most once an hour; after a failure the last answer stays while it still fits.
fn forecast(city: &City, now: u64) -> Option<Vec<(u64, f64, String)>> {
    let mut held = FORECAST.lock().ok()?;
    let due = held
        .as_ref()
        .is_none_or(|last| last.city != *city || Instant::now() >= last.next_try);
    if due {
        let fresh = fetch_forecast(city).map(|answer| forecast_hours(&answer, now));
        let keep = if fresh.is_some() {
            WEATHER_KEEP
        } else {
            WEATHER_RETRY
        };
        let old = held.take().filter(|last| last.city == *city);
        *held = Some(Forecast {
            city: city.clone(),
            hours: fresh
                .or_else(|| old.map(|last| last.hours))
                .unwrap_or_default(),
            next_try: Instant::now() + keep,
        });
    }
    let hours: Vec<_> = held
        .as_ref()?
        .hours
        .iter()
        .filter(|(at, _, _)| at + 3600 > now)
        .cloned()
        .collect();
    (!hours.is_empty()).then_some(hours)
}

// ---------------------------------------------------------------------------------------------------------------------
// Music and Spotify
// ---------------------------------------------------------------------------------------------------------------------

pub const PLAYERS: [(&str, &str); 2] = [
    ("Music", "com.apple.Music"),
    ("Spotify", "com.spotify.client"),
];

/// Fixed scripts: only one of the two known apps is ever named in them, and only while it is running.
pub fn player_script(player: &str, toggle: bool) -> Option<String> {
    let (_, bundle) = PLAYERS.iter().find(|(name, _)| *name == player)?;
    Some(if toggle {
        format!("tell application id \"{bundle}\" to playpause")
    } else {
        format!(
            "tell application id \"{bundle}\"\nset s to player state as text\nif s is \"stopped\" then return s\nreturn s & linefeed & (name of current track) & linefeed & (artist of current track)\nend tell"
        )
    })
}

pub fn run_player(player: &str, toggle: bool) -> Option<String> {
    let script = player_script(player, toggle)?;
    crate::global_clipboard::run_osascript(
        &script,
        Duration::from_secs(if toggle { 60 } else { 2 }),
    )
}

/// Reads Music and Spotify only when macOS already allows it: opening the launcher never brings up a question.
fn read_player() -> Value {
    let mut waiting = None;
    let mut paused = None;
    for (index, (player, _)) in PLAYERS.iter().enumerate() {
        match native::player_state(index as i32) {
            PlayerState::Allowed => {
                let value = play_card(player, &run_player(player, false).unwrap_or_default());
                if value["playing"] == true {
                    return value;
                }
                if value["ref"].is_string() {
                    paused.get_or_insert(value);
                }
            }
            PlayerState::Ask => {
                let mut value = card(
                    "play",
                    &format!("See what {player} plays"),
                    "macOS asks you once",
                    "Allow",
                );
                value["ref"] = json!(player);
                waiting.get_or_insert(value);
            }
            PlayerState::Refused => {
                let mut value = card(
                    "play",
                    &format!("{player} is not allowed"),
                    "Turn it on in System Settings",
                    "Open",
                );
                value["ref"] = json!("settings");
                waiting.get_or_insert(value);
            }
            PlayerState::Closed => {}
        }
    }
    paused.or(waiting).unwrap_or_else(nothing_playing)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlayerState {
    Closed,
    Allowed,
    Ask,
    Refused,
}

#[cfg(all(target_os = "macos", not(test)))]
pub mod native {
    use super::PlayerState;
    use serde_json::{json, Value};
    unsafe extern "C" {
        fn officekit_player_state(index: i32) -> i32;
        fn officekit_calendar_next() -> *mut std::ffi::c_char;
        fn officekit_calendar_free(pointer: *mut std::ffi::c_char);
        fn officekit_launcher_widget(bytes: *const u8, length: u64);
    }
    pub fn player_state(index: i32) -> PlayerState {
        match unsafe { officekit_player_state(index) } {
            1 => PlayerState::Allowed,
            2 => PlayerState::Ask,
            3 => PlayerState::Refused,
            _ => PlayerState::Closed,
        }
    }
    pub fn calendar_next() -> Value {
        unsafe {
            let pointer = officekit_calendar_next();
            if pointer.is_null() {
                return json!({"status": "error"});
            }
            let bytes = std::ffi::CStr::from_ptr(pointer).to_bytes();
            let value = if bytes.len() <= 16_384 {
                serde_json::from_slice(bytes).unwrap_or_else(|_| json!({"status": "error"}))
            } else {
                json!({"status": "error"})
            };
            officekit_calendar_free(pointer);
            value
        }
    }
    pub fn send(card: &[u8]) {
        unsafe { officekit_launcher_widget(card.as_ptr(), card.len() as u64) }
    }
}
#[cfg(any(not(target_os = "macos"), test))]
pub mod native {
    use super::PlayerState;
    use serde_json::{json, Value};
    pub fn player_state(_index: i32) -> PlayerState {
        PlayerState::Closed
    }
    pub fn calendar_next() -> Value {
        json!({"status": "unavailable"})
    }
    pub fn send(_card: &[u8]) {}
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading and showing
// ---------------------------------------------------------------------------------------------------------------------

/// The last card of each widget: shown at once the next time the launcher opens, and what a press acts on.
static LAST: LazyLock<Mutex<HashMap<String, Value>>> = LazyLock::new(Mutex::default);
static READING: Mutex<Vec<String>> = Mutex::new(Vec::new());

pub fn last(id: &str) -> Value {
    LAST.lock()
        .ok()
        .and_then(|last| last.get(id).cloned())
        .unwrap_or(Value::Null)
}

/// What the panel opens with: which widgets are shown, what each last said, and the temperature unit (Settings ›
/// General › Temperature, already resolved, so the widget and Home always agree).
pub fn panel(chosen: &Chosen, fahrenheit: bool) -> Value {
    let cards: Vec<Value> = WIDGETS
        .iter()
        .map(|(id, _)| match last(id) {
            Value::Null => card(id, "", "", ""),
            known => known,
        })
        .collect();
    json!({"shown": chosen.shown, "cards": cards, "fahrenheit": fahrenheit})
}

/// Reads these widgets, each on its own, and hands every card to the panel as it is ready.
pub fn refresh(app: &tauri::AppHandle, ids: Vec<String>, city: Option<City>) {
    for id in ids {
        {
            let Ok(mut reading) = READING.lock() else {
                return;
            };
            if reading.contains(&id) {
                continue;
            }
            reading.push(id.clone());
        }
        let (app, city) = (app.clone(), city.clone());
        std::thread::spawn(move || {
            let value = read(&app, &id, city.as_ref());
            if let Ok(mut reading) = READING.lock() {
                reading.retain(|other| *other != id);
            }
            if let Ok(bytes) = serde_json::to_vec(&value) {
                native::send(&bytes);
            }
            if let Ok(mut last) = LAST.lock() {
                last.insert(id, value);
            }
        });
    }
}

#[cfg(target_os = "macos")]
fn metrics() -> Value {
    crate::system_stats::metrics()
}
#[cfg(not(target_os = "macos"))]
fn metrics() -> Value {
    Value::Null
}

fn now() -> u64 {
    chrono::Utc::now().timestamp().max(0) as u64
}

fn read(app: &tauri::AppHandle, id: &str, city: Option<&City>) -> Value {
    match id {
        "mac" => mac_card(&metrics()),
        "disk" => disk_card(&metrics(), crate::storage_auto::last_reclaimable(app)),
        #[cfg(target_os = "macos")]
        "memory" => memory_card(
            &crate::system_processes::list(1, crate::system_processes::Sort::Memory),
            &metrics(),
        ),
        "next" => next_card(&native::calendar_next(), now()),
        "play" => read_player(),
        "clip" => clip_card(
            crate::global_clipboard::newest_clips(app).as_ref(),
            now() as f64,
        ),
        "break" => break_card(&crate::ergonomics::next_break(app)),
        "record" => record_card(crate::meeting_recording_active(app)),
        "weather" => {
            let now = now();
            let hours = city.and_then(|city| forecast(city, now));
            weather_card(city, hours.as_deref())
        }
        _ => card(id, "", "", ""),
    }
}

#[cfg(test)]
#[path = "launcher_widgets_tests.rs"]
mod tests;
