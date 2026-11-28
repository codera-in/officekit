//! Screenshot capture bar (docs/hld/screenshot-capture-bar.md).
//!
//! Pure core: `settings`, `stack`, `filters`, `originals`, `sources`, `media` (unit-tested).
//! `runtime` wires them to the native panel, the clipboard and the local media job queue.

pub mod filters;
pub mod media;
pub mod originals;
pub mod runtime;
pub mod settings;
pub mod sources;
pub mod stack;

pub use media::Sidecar;
pub use runtime::{runtime, start};
pub use stack::Source;
