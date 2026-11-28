//! Card stack for the capture bar: one pure state machine for timers, hover and menu pauses,
//! the stacking limit and dismissal. No I/O and no clock; the caller passes `now_ms`.
//!
//! Cards are removed only through `close_card` (pitfall P-001), so every close emits `Effect::Close`.

use std::path::PathBuf;

use uuid::Uuid;

pub const MAX_CARDS: usize = 3;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    Shortcut,
    Folder,
    Clipboard,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CardState {
    Compressing,
    Ready,
    Failed,
    AlreadyOptimal,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Card {
    pub id: Uuid,
    pub source: Source,
    pub path: PathBuf,
    pub input_bytes: u64,
    pub output_bytes: Option<u64>,
    pub state: CardState,
    pub deadline_ms: Option<u64>,
    pub hovered: bool,
    pub menu_open: bool,
}

/// Index 0 is the oldest card.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct CardStack {
    cards: Vec<Card>,
}

impl CardStack {
    pub fn cards(&self) -> &[Card] {
        &self.cards
    }

    pub fn get(&self, id: Uuid) -> Option<&Card> {
        self.cards.iter().find(|card| card.id == id)
    }

    pub fn get_mut(&mut self, id: Uuid) -> Option<&mut Card> {
        self.cards.iter_mut().find(|card| card.id == id)
    }

    fn position(&self, id: Uuid) -> Option<usize> {
        self.cards.iter().position(|card| card.id == id)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    Captured {
        id: Uuid,
        source: Source,
        path: PathBuf,
        input_bytes: u64,
    },
    Working(Uuid),
    Finished {
        id: Uuid,
        state: CardState,
        output_bytes: Option<u64>,
    },
    HoverEnter(Uuid),
    HoverLeave(Uuid),
    MenuOpen(Uuid),
    MenuClose(Uuid),
    Dismiss(Uuid),
    Tick,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Effect {
    Show(Uuid),
    Update(Uuid),
    Close(Uuid),
    Compress(Uuid),
}

/// Applies one event and returns what the UI and the job runner must do.
pub fn step(
    stack: &mut CardStack,
    now_ms: u64,
    close_after_ms: Option<u64>,
    event: Event,
) -> Vec<Effect> {
    let mut effects = Vec::new();
    match event {
        Event::Captured {
            id,
            source,
            path,
            input_bytes,
        } => {
            if stack.cards.iter().any(|card| card.path == path) {
                return effects;
            }
            if stack.cards.len() >= MAX_CARDS {
                let oldest = stack.cards[0].id;
                close_card(stack, oldest, &mut effects);
            }
            stack.cards.push(Card {
                id,
                source,
                path,
                input_bytes,
                output_bytes: None,
                state: CardState::Compressing,
                deadline_ms: None,
                hovered: false,
                menu_open: false,
            });
            effects.push(Effect::Show(id));
            effects.push(Effect::Compress(id));
            push_updates(stack, &mut effects, Some(id));
        }
        // One job per card: a second action while one runs is refused here, so the menu,
        // the hover keys and anything else that reaches Rust get the same answer.
        Event::Working(id) => {
            if let Some(card) = stack
                .get_mut(id)
                .filter(|card| card.state != CardState::Compressing)
            {
                card.state = CardState::Compressing;
                card.deadline_ms = None;
                effects.push(Effect::Update(id));
            }
        }
        Event::Finished {
            id,
            state,
            output_bytes,
        } => {
            if let Some(card) = stack.get_mut(id) {
                card.state = state;
                card.output_bytes = output_bytes;
                if !card.hovered && !card.menu_open {
                    card.deadline_ms = close_after_ms.map(|delay| now_ms + delay);
                }
                effects.push(Effect::Update(id));
            }
        }
        Event::HoverEnter(id) => {
            if let Some(card) = stack.get_mut(id) {
                card.hovered = true;
                card.deadline_ms = None;
                effects.push(Effect::Update(id));
            }
        }
        Event::HoverLeave(id) => {
            if let Some(card) = stack.get_mut(id) {
                card.hovered = false;
                restart_if_free(card, now_ms, close_after_ms);
                effects.push(Effect::Update(id));
            }
        }
        Event::MenuOpen(id) => {
            if let Some(card) = stack.get_mut(id) {
                card.menu_open = true;
                card.deadline_ms = None;
                effects.push(Effect::Update(id));
            }
        }
        Event::MenuClose(id) => {
            if let Some(card) = stack.get_mut(id) {
                card.menu_open = false;
                restart_if_free(card, now_ms, close_after_ms);
                effects.push(Effect::Update(id));
            }
        }
        Event::Dismiss(id) => {
            if stack.position(id).is_some() {
                close_card(stack, id, &mut effects);
                push_updates(stack, &mut effects, None);
            }
        }
        Event::Tick => {
            let expired: Vec<Uuid> = stack
                .cards
                .iter()
                .filter(|card| card.deadline_ms.is_some_and(|deadline| deadline <= now_ms))
                .map(|card| card.id)
                .collect();
            for id in &expired {
                close_card(stack, *id, &mut effects);
            }
            if !expired.is_empty() {
                push_updates(stack, &mut effects, None);
            }
        }
    }
    effects
}

/// Milliseconds until a card closes, or `None` when it has no timer (compressing, paused, or "Never").
pub fn remaining_ms(card: &Card, now_ms: u64) -> Option<u64> {
    card.deadline_ms
        .map(|deadline| deadline.saturating_sub(now_ms))
}

fn restart_if_free(card: &mut Card, now_ms: u64, close_after_ms: Option<u64>) {
    if !card.hovered && !card.menu_open && card.state != CardState::Compressing {
        card.deadline_ms = close_after_ms.map(|delay| now_ms + delay);
    }
}

/// The only place a card leaves the stack.
fn close_card(stack: &mut CardStack, id: Uuid, effects: &mut Vec<Effect>) {
    if let Some(index) = stack.position(id) {
        stack.cards.remove(index);
        effects.push(Effect::Close(id));
    }
}

/// Emits `Update` for every remaining card (except `skip`), oldest first.
fn push_updates(stack: &CardStack, effects: &mut Vec<Effect>, skip: Option<Uuid>) {
    effects.extend(
        stack
            .cards
            .iter()
            .map(|card| card.id)
            .filter(|id| Some(*id) != skip)
            .map(Effect::Update),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    const DELAY: u64 = 6_000;

    fn captured(stack: &mut CardStack, now: u64, close: Option<u64>, path: &str) -> Uuid {
        let id = Uuid::new_v4();
        step(
            stack,
            now,
            close,
            Event::Captured {
                id,
                source: Source::Shortcut,
                path: PathBuf::from(path),
                input_bytes: 1_000,
            },
        );
        id
    }

    fn finish(stack: &mut CardStack, now: u64, close: Option<u64>, id: Uuid, state: CardState) {
        step(
            stack,
            now,
            close,
            Event::Finished {
                id,
                state,
                output_bytes: Some(400),
            },
        );
    }

    fn ready_card(stack: &mut CardStack, now: u64, close: Option<u64>, path: &str) -> Uuid {
        let id = captured(stack, now, close, path);
        finish(stack, now, close, id, CardState::Ready);
        id
    }

    fn deadline(stack: &CardStack, id: Uuid) -> Option<u64> {
        stack.get(id).and_then(|card| card.deadline_ms)
    }

    #[test]
    fn a_ready_card_closes_exactly_at_the_delay_and_not_one_millisecond_before() {
        let mut stack = CardStack::default();
        let id = ready_card(&mut stack, 0, Some(DELAY), "/a.png");
        assert_eq!(
            step(&mut stack, DELAY - 1, Some(DELAY), Event::Tick),
            vec![]
        );
        assert!(stack.get(id).is_some());
        assert_eq!(
            step(&mut stack, DELAY, Some(DELAY), Event::Tick),
            vec![Effect::Close(id)]
        );
        assert!(stack.get(id).is_none());
    }

    #[test]
    fn remaining_time_counts_down_and_is_none_without_a_timer() {
        let mut stack = CardStack::default();
        let id = ready_card(&mut stack, 1_000, Some(DELAY), "/a.png");
        let card = stack.get(id).unwrap();
        assert_eq!(remaining_ms(card, 1_000), Some(DELAY));
        assert_eq!(remaining_ms(card, 4_000), Some(DELAY - 3_000));
        assert_eq!(remaining_ms(card, 1_000_000), Some(0));
        let compressing = captured(&mut stack, 0, Some(DELAY), "/b.png");
        assert_eq!(remaining_ms(stack.get(compressing).unwrap(), 0), None);
    }

    #[test]
    fn hover_pauses_the_timer_and_leaving_restarts_the_full_delay() {
        let mut stack = CardStack::default();
        let id = ready_card(&mut stack, 0, Some(DELAY), "/a.png");
        step(&mut stack, 2_000, Some(DELAY), Event::HoverEnter(id));
        assert_eq!(deadline(&stack, id), None);
        assert_eq!(
            step(&mut stack, 1_000_000, Some(DELAY), Event::Tick),
            vec![],
            "a hovered card never closes"
        );
        step(&mut stack, 10_000, Some(DELAY), Event::HoverLeave(id));
        assert_eq!(deadline(&stack, id), Some(10_000 + DELAY));
        assert_eq!(
            step(&mut stack, 10_000 + DELAY - 1, Some(DELAY), Event::Tick),
            vec![]
        );
        assert_eq!(
            step(&mut stack, 10_000 + DELAY, Some(DELAY), Event::Tick),
            vec![Effect::Close(id)]
        );
    }

    #[test]
    fn finishing_while_hovered_does_not_start_the_timer() {
        let mut stack = CardStack::default();
        let id = captured(&mut stack, 0, Some(DELAY), "/a.png");
        step(&mut stack, 100, Some(DELAY), Event::HoverEnter(id));
        finish(&mut stack, 200, Some(DELAY), id, CardState::Ready);
        assert_eq!(deadline(&stack, id), None);
    }

    #[test]
    fn an_open_menu_pauses_the_timer_until_it_closes() {
        let mut stack = CardStack::default();
        let id = ready_card(&mut stack, 0, Some(DELAY), "/a.png");
        step(&mut stack, 1_000, Some(DELAY), Event::MenuOpen(id));
        assert_eq!(deadline(&stack, id), None);
        assert_eq!(
            step(&mut stack, 50_000, Some(DELAY), Event::Tick),
            vec![],
            "an open menu keeps the card"
        );
        step(&mut stack, 20_000, Some(DELAY), Event::MenuClose(id));
        assert_eq!(deadline(&stack, id), Some(20_000 + DELAY));
        assert_eq!(
            step(&mut stack, 20_000 + DELAY, Some(DELAY), Event::Tick),
            vec![Effect::Close(id)]
        );
    }

    #[test]
    fn a_card_with_both_hover_and_menu_only_closes_after_both_end() {
        let mut stack = CardStack::default();
        let id = ready_card(&mut stack, 0, Some(DELAY), "/a.png");
        step(&mut stack, 1_000, Some(DELAY), Event::HoverEnter(id));
        step(&mut stack, 1_500, Some(DELAY), Event::MenuOpen(id));
        step(&mut stack, 2_000, Some(DELAY), Event::HoverLeave(id));
        assert_eq!(deadline(&stack, id), None, "menu still open");
        assert_eq!(step(&mut stack, 99_999, Some(DELAY), Event::Tick), vec![]);

        step(&mut stack, 3_000, Some(DELAY), Event::MenuOpen(id));
        step(&mut stack, 3_500, Some(DELAY), Event::HoverEnter(id));
        step(&mut stack, 4_000, Some(DELAY), Event::MenuClose(id));
        assert_eq!(deadline(&stack, id), None, "still hovered");

        step(&mut stack, 5_000, Some(DELAY), Event::HoverLeave(id));
        assert_eq!(deadline(&stack, id), Some(5_000 + DELAY));
    }

    #[test]
    fn never_has_no_timer_and_never_closes() {
        let mut stack = CardStack::default();
        let id = ready_card(&mut stack, 0, None, "/a.png");
        assert_eq!(deadline(&stack, id), None);
        assert_eq!(
            step(&mut stack, 1_000_000_000, None, Event::Tick),
            vec![],
            "Never keeps the card"
        );
        assert!(stack.get(id).is_some());
    }

    #[test]
    fn a_compressing_card_has_no_deadline_and_tick_does_not_close_it() {
        let mut stack = CardStack::default();
        let id = captured(&mut stack, 0, Some(DELAY), "/a.png");
        assert_eq!(stack.get(id).unwrap().state, CardState::Compressing);
        assert_eq!(deadline(&stack, id), None);
        assert_eq!(
            step(&mut stack, 1_000_000, Some(DELAY), Event::Tick),
            vec![]
        );
        assert!(stack.get(id).is_some());
    }

    #[test]
    fn working_again_clears_a_running_timer() {
        let mut stack = CardStack::default();
        let id = ready_card(&mut stack, 0, Some(DELAY), "/a.png");
        step(&mut stack, 100, Some(DELAY), Event::Working(id));
        assert_eq!(stack.get(id).unwrap().state, CardState::Compressing);
        assert_eq!(deadline(&stack, id), None);
    }

    #[test]
    fn a_second_job_on_a_busy_card_is_refused() {
        let mut stack = CardStack::default();
        let id = captured(&mut stack, 0, Some(DELAY), "/a.png");
        assert_eq!(
            step(&mut stack, 10, Some(DELAY), Event::Working(id)),
            vec![],
            "auto-compress is still running"
        );
        finish(&mut stack, 20, Some(DELAY), id, CardState::Ready);
        assert_eq!(
            step(&mut stack, 30, Some(DELAY), Event::Working(id)),
            vec![Effect::Update(id)]
        );
        assert_eq!(
            step(&mut stack, 40, Some(DELAY), Event::Working(id)),
            vec![]
        );
    }

    #[test]
    fn leaving_a_compressing_card_does_not_start_the_timer() {
        let mut stack = CardStack::default();
        let id = captured(&mut stack, 0, Some(DELAY), "/a.png");
        step(&mut stack, 10, Some(DELAY), Event::HoverEnter(id));
        step(&mut stack, 20, Some(DELAY), Event::HoverLeave(id));
        assert_eq!(deadline(&stack, id), None);
        assert_eq!(
            step(&mut stack, DELAY * 10, Some(DELAY), Event::Tick),
            vec![]
        );
        assert!(stack.get(id).is_some());
    }

    #[test]
    fn closing_the_menu_on_a_working_card_does_not_start_the_timer() {
        let mut stack = CardStack::default();
        let id = ready_card(&mut stack, 0, Some(DELAY), "/a.png");
        step(&mut stack, 10, Some(DELAY), Event::MenuOpen(id));
        step(&mut stack, 20, Some(DELAY), Event::Working(id));
        step(&mut stack, 30, Some(DELAY), Event::MenuClose(id));
        assert_eq!(deadline(&stack, id), None);
        assert_eq!(
            step(&mut stack, DELAY * 10, Some(DELAY), Event::Tick),
            vec![]
        );
        assert!(stack.get(id).is_some());
    }

    #[test]
    fn a_failed_card_still_closes_after_the_delay() {
        let mut stack = CardStack::default();
        let id = captured(&mut stack, 0, Some(DELAY), "/a.png");
        finish(&mut stack, 1_000, Some(DELAY), id, CardState::Failed);
        assert_eq!(deadline(&stack, id), Some(1_000 + DELAY));
        assert_eq!(
            step(&mut stack, 1_000 + DELAY, Some(DELAY), Event::Tick),
            vec![Effect::Close(id)]
        );
    }

    #[test]
    fn a_fourth_capture_closes_the_oldest_card_first() {
        let mut stack = CardStack::default();
        let first = captured(&mut stack, 0, Some(DELAY), "/1.png");
        let second = captured(&mut stack, 0, Some(DELAY), "/2.png");
        let third = captured(&mut stack, 0, Some(DELAY), "/3.png");
        let fourth = Uuid::new_v4();
        let effects = step(
            &mut stack,
            0,
            Some(DELAY),
            Event::Captured {
                id: fourth,
                source: Source::Folder,
                path: PathBuf::from("/4.png"),
                input_bytes: 10,
            },
        );
        assert_eq!(effects[0], Effect::Close(first));
        assert_eq!(effects[1], Effect::Show(fourth));
        assert_eq!(effects[2], Effect::Compress(fourth));
        assert!(effects.contains(&Effect::Update(second)));
        assert!(effects.contains(&Effect::Update(third)));
        let ids: Vec<Uuid> = stack.cards().iter().map(|card| card.id).collect();
        assert_eq!(ids, vec![second, third, fourth]);
        assert_eq!(stack.cards().len(), MAX_CARDS);
    }

    #[test]
    fn dismiss_closes_only_that_card() {
        let mut stack = CardStack::default();
        let first = ready_card(&mut stack, 0, Some(DELAY), "/1.png");
        let second = ready_card(&mut stack, 0, Some(DELAY), "/2.png");
        assert_eq!(
            step(&mut stack, 10, Some(DELAY), Event::Dismiss(first)),
            vec![Effect::Close(first), Effect::Update(second)]
        );
        assert!(stack.get(first).is_none());
        assert!(stack.get(second).is_some());
    }

    #[test]
    fn a_duplicate_path_is_ignored() {
        let mut stack = CardStack::default();
        captured(&mut stack, 0, Some(DELAY), "/same.png");
        let again = Uuid::new_v4();
        let effects = step(
            &mut stack,
            0,
            Some(DELAY),
            Event::Captured {
                id: again,
                source: Source::Clipboard,
                path: PathBuf::from("/same.png"),
                input_bytes: 10,
            },
        );
        assert_eq!(effects, vec![]);
        assert_eq!(stack.cards().len(), 1);
        assert!(stack.get(again).is_none());
    }

    #[test]
    fn events_for_an_unknown_card_are_ignored() {
        let mut stack = CardStack::default();
        let known = ready_card(&mut stack, 0, Some(DELAY), "/a.png");
        let unknown = Uuid::new_v4();
        for event in [
            Event::Working(unknown),
            Event::Finished {
                id: unknown,
                state: CardState::Ready,
                output_bytes: None,
            },
            Event::HoverEnter(unknown),
            Event::HoverLeave(unknown),
            Event::MenuOpen(unknown),
            Event::MenuClose(unknown),
            Event::Dismiss(unknown),
        ] {
            assert_eq!(step(&mut stack, 1, Some(DELAY), event), vec![]);
        }
        assert_eq!(stack.cards().len(), 1);
        assert!(stack.get(known).is_some());
    }

    #[test]
    fn an_already_optimal_card_closes_after_the_delay() {
        let mut stack = CardStack::default();
        let id = captured(&mut stack, 0, Some(DELAY), "/a.png");
        finish(&mut stack, 0, Some(DELAY), id, CardState::AlreadyOptimal);
        assert_eq!(
            step(&mut stack, DELAY, Some(DELAY), Event::Tick),
            vec![Effect::Close(id)]
        );
    }
}
