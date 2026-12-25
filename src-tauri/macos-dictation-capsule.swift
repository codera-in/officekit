import AppKit
import QuartzCore

// The dictation capsule: one slim glass pill that grows from "Getting mic ready…" into the live microphone bars and
// words, settles into a wave while the words are written, then draws a check and shrinks away. Every moving value is
// a spring stepped by the screen's own refresh, only while the capsule is on screen, so any state can interrupt any
// other from wherever it is. macos-dictation.swift owns the panel, the session and what the capsule says.

enum DictationCapsuleStage: Equatable { case hidden, warming, listening, transcribing, done, failed }

/// The failure prefix the overlay text carries (the capsule shows its red dot instead).
let dictationOverlayFailurePrefix = "⚠︎ "

/// What the capsule shows for the overlay's current text.
func dictationCapsuleStage(shownText: String, processing: Bool) -> DictationCapsuleStage {
    if shownText.hasPrefix(dictationOverlayFailurePrefix) { return .failed }
    if processing { return .transcribing }
    return shownText == dictationOverlayStartingText ? .warming : .listening
}

/// The words line: the newest words stay, older ones make way.
func dictationOverlayWords(_ text: String, limit: Int = 108) -> String {
    let compact = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    guard compact.count > limit else { return compact }
    let tail = compact.suffix(limit)
    let start = tail.firstIndex(of: " ").map { tail.index(after: $0) } ?? tail.startIndex
    return "…" + tail[start...]
}

/// The part of `next` that was not on screen before; all of it when the words were rewritten.
func dictationCapsuleNewWords(from old: String, to next: String) -> String {
    guard !old.isEmpty else { return next }
    if next.hasPrefix(old) { return String(next.dropFirst(old.count)) }
    guard let kept = next.range(of: String(old.suffix(24)), options: .backwards) else { return next }
    return String(next[kept.upperBound...])
}

/// A microphone level (RMS) as 0…1 on a loudness scale: a quiet laptop microphone moves the bars too.
func dictationCapsuleLoudness(_ rms: Float) -> Double {
    guard rms.isFinite, rms > 0 else { return 0 }
    return min(1, max(0, (20 * log10(Double(rms)) + 60) / 36))
}

let dictationCapsuleBarCount = 16

/// One bar's height for a loudness: the middle bars reach further, and each wavers a little differently.
func dictationCapsuleBarHeight(_ index: Int, loudness: Double, time: Double) -> Double {
    let position = Double(index) / Double(dictationCapsuleBarCount - 1) * 2 - 1
    let reach = 1 - 0.45 * position * position
    let waver = 0.64 + 0.36 * sin(time * (5.1 + Double(index % 5) * 1.3) + Double(index) * 2.4)
    return 3 + (OfficeKitPanelSpec.HUD.barMaxHeight - 3) * min(1, max(0, loudness)) * reach * waver
}

/// A capsule narrower or wider than the 360 × 116 box it is placed by keeps the box's place on the screen: at the
/// left edge it grows to the right, at the right edge to the left, in the middle both ways.
func dictationCapsuleOrigin(box: CGPoint, size: CGSize, screen: CGRect) -> CGPoint {
    func place(_ start: CGFloat, _ low: CGFloat, _ room: CGFloat, _ full: CGFloat, _ length: CGFloat) -> CGFloat {
        let part = room > full ? min(1, max(0, (start - low) / (room - full))) : 0.5
        return start + part * (full - length)
    }
    return CGPoint(
        x: place(box.x, screen.minX, screen.width, dictationOverlaySize.width, size.width),
        y: place(box.y, screen.minY, screen.height, dictationOverlaySize.height, size.height))
}

/// The box that puts a capsule exactly where it was dropped (the inverse of `dictationCapsuleOrigin`).
func dictationCapsuleBox(capsule: CGRect, screen: CGRect) -> CGPoint {
    func solve(_ start: CGFloat, _ low: CGFloat, _ room: CGFloat, _ full: CGFloat, _ length: CGFloat) -> CGFloat {
        guard room > full, room > length else { return start }
        let k = (full - length) / (room - full)
        return min(low + room - full, max(low, (start + k * low) / (1 + k)))
    }
    return CGPoint(
        x: solve(capsule.minX, screen.minX, screen.width, dictationOverlaySize.width, capsule.width),
        y: solve(capsule.minY, screen.minY, screen.height, dictationOverlaySize.height, capsule.height))
}

/// A damped spring that keeps its speed when its target changes, so motion can be interrupted anywhere.
struct DictationSpring {
    var value: Double
    var target: Double
    var speed = 0.0
    var response = 0.28
    var damping = 1.0

    init(_ value: Double, response: Double = 0.28, damping: Double = 1) {
        self.value = value
        target = value
        self.response = response
        self.damping = damping
    }

    mutating func step(_ dt: Double) {
        let w = 2 * Double.pi / response
        var left = min(dt, 0.1)
        while left > 0 { // small fixed steps stay stable after a slow frame
            let h = min(left, 1.0 / 240)
            speed += (w * w * (target - value) - 2 * damping * w * speed) * h
            value += speed * h
            left -= h
        }
        if abs(target - value) < 0.0005, abs(speed) < 0.0005 { settle() }
    }

    mutating func settle() { value = target; speed = 0 }
}

/// The room around the 360 × 116 box: the capsule may grow past it on either side and rises in from its edge.
let dictationCapsuleMargin = CGSize(width: 160, height: 24)

final class DictationCapsuleView: NSView {
    private typealias Spec = OfficeKitPanelSpec.HUD
    private static let maxWidth: CGFloat = 520
    private static let barsWidth = CGFloat(dictationCapsuleBarCount) * 5 - 2
    private static let titleFont = NSFont.systemFont(ofSize: CGFloat(Spec.font), weight: .medium)
    private static let wordsFont = NSFont.systemFont(ofSize: 12)
    private static let rightWidth: CGFloat = 80

    /// The capsule moved, faded or changed size: the panel follows with its opacity and shadow.
    var onFrame: ((_ opacity: CGFloat) -> Void)?
    var onHidden: (() -> Void)?
    /// Where a capsule of this size sits in this view.
    var place: (CGSize) -> CGPoint = { _ in .zero }
    /// +1 when the capsule rises from the bottom of the screen, -1 when it drops from the top.
    var entrance: CGFloat = 1
    var reduceMotion: () -> Bool = { false }

    /// Tests draw the way out without a window on the screen.
    var steppedByHand = false

    private(set) var stage = DictationCapsuleStage.hidden
    let body = NSView()
    private let glass = OfficeKitGlassBackground(cornerRadius: dictationOverlayCornerRadius)
    private let content = NSView()
    private let title = NSTextField(labelWithString: "")
    private let oldTitle = NSTextField(labelWithString: "")
    private let wordsClip = NSView()
    private let words = NSTextField(labelWithString: "")
    private let wordsMask = CAGradientLayer()
    private let esc = NSTextField(labelWithString: "esc")
    private let escRing = CALayer()
    let stop = PointerButton(title: "", target: nil, action: nil)
    private let stopMark = CALayer()
    private let dot = CALayer()
    private let ring = CALayer()
    private let check = CAShapeLayer()
    private let bars = (0..<dictationCapsuleBarCount).map { _ in CALayer() }

    private var width = DictationSpring(120, response: 0.36, damping: 0.78)
    private var height = DictationSpring(Spec.height, response: 0.32, damping: 0.9)
    private var appear = DictationSpring(0, response: 0.3)
    private var barsShown = DictationSpring(0, response: 0.34)
    private var controlsShown = DictationSpring(0, response: 0.34)
    private var wordsShown = DictationSpring(0, response: 0.34)
    private var wave = DictationSpring(0, response: 0.4)
    private var checked = DictationSpring(0, response: 0.42)
    private var wordsX = DictationSpring(0, response: 0.42)
    private var titleFade = 1.0
    private var newWordsFade = 1.0
    private var shake = 0.0
    private var wordsText = ""
    private var newWordsCount = 0
    private var loudness = 0.0
    private var barLevels = [Double](repeating: 0, count: dictationCapsuleBarCount)
    private var sinceLevel = 0.0
    private var time = 0.0
    private var hold: Double?
    private var link: CADisplayLink?
    private var lastTick: CFTimeInterval?

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        addSubview(body)
        body.wantsLayer = true
        body.addSubview(glass)
        content.wantsLayer = true
        content.layer?.masksToBounds = true
        content.autoresizingMask = [.width, .height]
        body.addSubview(content)
        for bar in bars { bar.cornerRadius = CGFloat(Spec.barWidth) / 2; content.layer?.addSublayer(bar) }
        for layer in [ring, dot, check] { content.layer?.addSublayer(layer) }
        ring.borderWidth = 1.5
        dot.cornerRadius = dictationOverlayDotSize / 2
        dot.shadowOffset = .zero
        dot.shadowRadius = 4
        check.fillColor = nil
        check.lineWidth = 2.2
        check.lineCap = .round
        check.lineJoin = .round
        let mark = CGMutablePath()
        mark.move(to: CGPoint(x: 1.5, y: 7))
        mark.addLine(to: CGPoint(x: 5.5, y: 3))
        mark.addLine(to: CGPoint(x: 13, y: 11.5))
        check.path = mark
        for label in [title, oldTitle] {
            label.font = Self.titleFont
            label.textColor = OfficeKitGlassInk.primary
            label.maximumNumberOfLines = 3
            label.lineBreakMode = .byWordWrapping
            label.cell?.truncatesLastVisibleLine = true
            content.addSubview(label)
        }
        oldTitle.setAccessibilityElement(false)
        wordsClip.wantsLayer = true
        wordsClip.layer?.masksToBounds = true
        wordsMask.startPoint = CGPoint(x: 0, y: 0.5)
        wordsMask.endPoint = CGPoint(x: 1, y: 0.5)
        words.font = Self.wordsFont
        words.lineBreakMode = .byClipping
        wordsClip.addSubview(words)
        content.addSubview(wordsClip)
        esc.font = .systemFont(ofSize: 10.5, weight: .medium)
        esc.textColor = OfficeKitGlassInk.secondary
        esc.alignment = .center
        esc.wantsLayer = true
        esc.setAccessibilityElement(false)
        escRing.cornerRadius = 5
        escRing.borderWidth = 1
        content.layer?.addSublayer(escRing)
        content.addSubview(esc)
        stop.isBordered = false
        stop.wantsLayer = true
        stop.layer?.cornerRadius = 12
        stopMark.cornerRadius = 2
        stopMark.frame = CGRect(x: 8, y: 8, width: 8, height: 8)
        stop.layer?.addSublayer(stopMark)
        stop.toolTip = "Cancel · nothing is pasted"
        stop.setAccessibilityLabel("Cancel dictation")
        content.addSubview(stop)
        colour()
        draw()
    }

    required init?(coder: NSCoder) { nil }

    deinit { link?.invalidate() }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        colour()
    }

    /// Clicks outside the capsule belong to the app underneath.
    override func hitTest(_ point: NSPoint) -> NSView? {
        let hit = super.hitTest(point)
        return hit === self ? nil : hit
    }

    /// Shows a stage. `hold` leaves again after that many seconds. Main thread.
    func show(_ next: DictationCapsuleStage, title text: String, words spoken: String = "", hold seconds: Double? = nil) {
        let entering = stage == .hidden
        let fresh = appear.value < 0.02
        if next == .failed, stage != .failed, !entering { shake = 1 }
        stage = next
        hold = seconds
        let still = reduceMotion()
        if text != title.stringValue {
            oldTitle.stringValue = title.stringValue
            oldTitle.frame = title.frame
            title.stringValue = text
            titleFade = fresh || still ? 1 : 0
        }
        setWords(spoken, fresh: fresh)
        let live = next == .listening || next == .transcribing
        barsShown.target = live ? 1 : 0
        controlsShown.target = live ? 1 : 0
        wordsShown.target = live && !spoken.isEmpty ? 1 : 0
        wordsShown.response = live ? 0.34 : 0.16
        wave.target = next == .transcribing ? 1 : 0
        checked.target = next == .done ? 1 : 0
        appear.target = 1
        if next != .listening { loudness = 0 }
        let size = fittingSize(live: live)
        width.target = size.width
        height.target = size.height
        if fresh {
            // Starts compact; a press on a warm microphone opens straight into the bars.
            for spring in [\DictationCapsuleView.barsShown, \.controlsShown, \.wordsShown, \.wave, \.checked, \.height] { self[keyPath: spring].settle() }
            width.value = size.width * 0.86
            width.speed = 0
            time = 0
            barLevels = barLevels.map { _ in 0 }
        }
        if still { settle() }
        colour()
        draw()
        start()
    }

    /// Shrinks away and calls `onHidden` once it is gone.
    func hide() {
        guard stage != .hidden else { return }
        stage = .hidden
        hold = nil
        appear.target = 0
        width.target = max(Double(Spec.height), width.value * 0.55)
        controlsShown.target = 0
        if reduceMotion() || (window?.isVisible != true && !steppedByHand) {
            settle()
            draw()
            finishHiding()
        }
    }

    func level(_ rms: Float) {
        guard stage == .listening else { return }
        loudness = dictationCapsuleLoudness(rms)
        sinceLevel = 0
    }

    /// Advances every moving value by `dt` seconds and draws. The display link calls it; tests call it directly.
    func step(_ dt: Double) {
        let still = reduceMotion()
        time += dt
        sinceLevel += dt
        if sinceLevel > 0.3 { loudness = 0 }
        if let left = hold { hold = left - dt; if left - dt <= 0 { hide() } }
        titleFade = min(1, titleFade + dt / 0.24)
        newWordsFade = min(1, newWordsFade + dt / 0.35)
        shake = max(0, shake - dt / 0.4)
        for index in barLevels.indices {
            let gap = loudness - barLevels[index]
            // Up at once, down slowly; neighbours fall at slightly different speeds.
            let pace = gap > 0 ? 0.035 : 0.16 + 0.02 * Double(index * 7 % 5)
            barLevels[index] += gap * (1 - exp(-dt / pace))
        }
        if still { settle() } else {
            for spring in [\DictationCapsuleView.width, \.height, \.appear, \.barsShown, \.controlsShown, \.wordsShown, \.wave, \.checked, \.wordsX] {
                self[keyPath: spring].step(dt)
            }
        }
        draw()
        if stage == .hidden, appear.value < 0.02 { finishHiding() }
    }

    /// The capsule's box in this view, at rest.
    var restingSize: CGSize { CGSize(width: width.target, height: height.target) }
    var moving: Bool { link != nil }

    // MARK: Private

    private func settle() {
        for spring in [\DictationCapsuleView.width, \.height, \.appear, \.barsShown, \.controlsShown, \.wordsShown, \.wave, \.checked, \.wordsX] {
            self[keyPath: spring].settle()
        }
        titleFade = 1
        newWordsFade = 1
        shake = 0
    }

    private func start() {
        guard link == nil, window?.isVisible == true else { return }
        lastTick = nil
        let link = displayLink(target: self, selector: #selector(tick(_:)))
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    /// The panel came on screen after the stage was set.
    func panelShown() { if stage != .hidden { start() } }

    @objc private func tick(_ link: CADisplayLink) {
        step(link.timestamp - (lastTick ?? link.timestamp - link.duration))
        lastTick = link.timestamp
    }

    private func finishHiding() {
        link?.invalidate()
        link = nil
        guard stage == .hidden else { return }
        appear.settle()
        wordsText = ""
        onHidden?()
    }

    private func measure(_ text: String, _ font: NSFont) -> CGFloat {
        ceil((text as NSString).size(withAttributes: [.font: font]).width) + 5
    }

    private func fittingSize(live: Bool) -> (width: Double, height: Double) {
        if stage == .failed {
            let limit = CGFloat(Spec.failureMaxWidth) - 48
            let one = measure(title.stringValue, Self.titleFont)
            let textWidth = min(limit, one)
            let lines = ceil(title.sizeThatFits(NSSize(width: textWidth, height: 200)).height)
            return (Double(48 + textWidth), max(Spec.height, Double(lines) + 22))
        }
        let titleWidth = measure(title.stringValue, Self.titleFont)
        guard live else { return (Double((stage == .done ? 35 : 32) + titleWidth + 14), Spec.height) }
        let fixed = 32 + Self.barsWidth + 12 + Self.rightWidth
        let text = max(titleWidth, wordsText.isEmpty ? 0 : measure(wordsText, Self.wordsFont))
        // The capsule only grows while you speak, so it does not twitch when the words are corrected.
        let wanted = min(Self.maxWidth, fixed + text)
        let keep = wordsText.isEmpty || appear.value < 0.02 ? 0 : min(Self.maxWidth, CGFloat(width.target))
        return (Double(max(wanted, keep)), Spec.height)
    }

    private func setWords(_ next: String, fresh: Bool) {
        guard next != wordsText else { return }
        defer { wordsText = next.isEmpty && !fresh ? wordsText : next }
        guard !next.isEmpty else { return } // the old words fade out with the line
        let added = dictationCapsuleNewWords(from: wordsShown.value < 0.02 ? "" : wordsText, to: next)
        newWordsCount = added.count
        newWordsFade = 0
        let oldEnd = CGFloat(wordsX.value) + measure(wordsText, Self.wordsFont)
        let kept = measure(String(next.dropLast(added.count)), Self.wordsFont)
        if added.count < next.count { wordsX.value = Double(oldEnd - kept) } else { wordsX.value = .nan }
    }

    private func ink(_ color: NSColor) -> CGColor { officeKitGlassCGColor(color, in: self) }

    private func colour() {
        let meter = ink(OfficeKitGlassInk.meter)
        for bar in bars { bar.backgroundColor = meter }
        let state: CGColor
        switch stage {
        case .warming, .hidden: state = ink(OfficeKitGlassInk.amber)
        case .listening, .done: state = officeKitGlassColor(Spec.live).cgColor
        case .transcribing: state = meter
        case .failed: state = officeKitGlassColor(Spec.failed).cgColor
        }
        if stage != .hidden { dot.backgroundColor = state; dot.shadowColor = state }
        ring.borderColor = ink(OfficeKitGlassInk.amber)
        check.strokeColor = ink(OfficeKitGlassInk.good)
        escRing.borderColor = ink(OfficeKitGlassInk.hairline)
        stop.layer?.backgroundColor = ink(OfficeKitGlassInk.hoverFill)
        stopMark.backgroundColor = ink(OfficeKitGlassInk.primary)
    }

    private func draw() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        let still = reduceMotion()
        let size = CGSize(width: max(Spec.height, width.value), height: height.value)
        var origin = place(CGSize(width: size.width, height: size.height))
        origin.y -= entrance * 16 * CGFloat(1 - appear.value)
        origin.x += CGFloat(sin(shake * 5 * .pi) * 3 * shake)
        body.frame = CGRect(origin: origin, size: size)
        let radius = min(size.height / 2, CGFloat(22 - 6 * min(1, max(0, (height.value - Spec.height) / 18))))
        glass.frame = body.bounds
        glass.cornerRadius = radius
        glass.layoutSubtreeIfNeeded()
        content.frame = body.bounds
        content.layer?.cornerRadius = radius
        let mid = size.height / 2
        let reveal = CGFloat(min(1, max(0, barsShown.value)))
        let done = CGFloat(min(1, max(0, checked.value)))

        // The dot: breathing amber, live green (it swells a little with the voice), or red.
        let voice = barLevels.reduce(0, +) / Double(barLevels.count)
        let swell = still || stage != .listening ? 0 : CGFloat(voice) * 2.5
        let dotSize = dictationOverlayDotSize
        dot.bounds = CGRect(x: 0, y: 0, width: dotSize, height: dotSize)
        dot.position = CGPoint(x: 18, y: mid)
        dot.transform = CATransform3DMakeScale(1 + swell / dotSize, 1 + swell / dotSize, 1)
        dot.opacity = Float(1 - done)
        dot.shadowOpacity = stage == .listening ? 0.7 : 0
        let beat = CGFloat((time / 1.2).truncatingRemainder(dividingBy: 1))
        ring.isHidden = still || stage != .warming
        ring.bounds = CGRect(x: 0, y: 0, width: dotSize + 14 * beat, height: dotSize + 14 * beat)
        ring.cornerRadius = ring.bounds.width / 2
        ring.position = dot.position
        ring.opacity = Float(0.7 * (1 - beat))
        check.frame = CGRect(x: 14, y: mid - 7, width: 15, height: 15)
        check.strokeEnd = done
        check.opacity = done > 0.02 ? 1 : 0

        // The bars grow out of the dot one after another.
        for (index, bar) in bars.enumerated() {
            let own = min(1, max(0, reveal * 1.8 - CGFloat(index) / CGFloat(bars.count) * 0.8))
            let breath = still ? 0 : 0.7 * (1 + sin(time * 2.2 - Double(index) * 0.5))
            var tall = dictationCapsuleBarHeight(index, loudness: barLevels[index], time: still ? Double(index) : time) + breath
            let crest = still ? 0.15 : pow(0.5 + 0.5 * sin(time * 6.5 - Double(index) * 0.62), 2)
            tall += (4 + 11 * crest - tall) * min(1, max(0, wave.value))
            bar.bounds = CGRect(x: 0, y: 0, width: CGFloat(Spec.barWidth), height: max(3, CGFloat(tall) * own))
            bar.position = CGPoint(x: 32 + 1.5 + CGFloat(index) * 5 * (0.4 + 0.6 * reveal), y: mid)
            bar.opacity = Float(own)
        }

        let left = 32 + (Self.barsWidth + 12) * reveal + 3 * done
        let controls = CGFloat(min(1, max(0, controlsShown.value)))
        let room = max(10, size.width - left - 14 - (Self.rightWidth - 14) * controls)
        let lift = CGFloat(min(1, max(0, wordsShown.value)))
        let titleHeight = stage == .failed ? ceil(title.sizeThatFits(NSSize(width: width.target - 48, height: 200)).height) : 18
        // While the capsule grows, the title keeps its full width and is uncovered rather than squeezed.
        let titleWidth = stage == .failed ? width.target - 48 : max(room, measure(title.stringValue, Self.titleFont))
        title.frame = CGRect(x: left, y: mid - titleHeight / 2 + 8 * lift, width: titleWidth, height: titleHeight)
        oldTitle.frame = CGRect(x: left, y: mid - 9 + 8 * lift, width: max(room, 400), height: 18)
        // One title leaves before the next arrives, so they never read as one smear.
        title.alphaValue = CGFloat(max(0, (titleFade - 0.4) / 0.6))
        oldTitle.alphaValue = CGFloat(max(0, 1 - titleFade / 0.45))
        oldTitle.isHidden = titleFade >= 1
        drawWords(CGRect(x: left, y: mid - 17, width: room, height: 16), lift: lift, still: still)

        let edge = size.width - 10 + 40 * (1 - controls)
        stop.frame = CGRect(x: edge - 24, y: mid - 12, width: 24, height: 24)
        esc.frame = CGRect(x: edge - 24 - 8 - 28, y: mid - 7, width: 28, height: 14)
        escRing.frame = esc.frame.insetBy(dx: 0, dy: -2)
        for view in [stop, esc] { view.alphaValue = controls }
        escRing.opacity = Float(controls)
        stop.isHidden = controls < 0.05
        onFrame?(CGFloat(min(1, max(0, appear.value))))
    }

    private func drawWords(_ frame: CGRect, lift: CGFloat, still: Bool) {
        wordsClip.frame = frame
        wordsClip.alphaValue = lift
        guard lift > 0.01 || !wordsText.isEmpty else { return }
        let full = measure(wordsText, Self.wordsFont)
        // Aims for the room the capsule is growing to, so words glide once instead of chasing the edge.
        wordsX.target = Double(min(0, max(frame.width, CGFloat(width.target) - 32 - Self.barsWidth - 12 - Self.rightWidth) - full))
        if wordsX.value.isNaN || still { wordsX.settle() }
        let x = CGFloat(wordsX.value)
        words.frame = CGRect(x: x, y: 0, width: full + 4, height: 16)
        let text = NSMutableAttributedString(string: wordsText, attributes: [
            .font: Self.wordsFont, .foregroundColor: OfficeKitGlassInk.secondary,
        ])
        if newWordsFade < 1, newWordsCount > 0, newWordsCount <= wordsText.count {
            let start = wordsText.index(wordsText.endIndex, offsetBy: -newWordsCount)
            let alpha = CGFloat(newWordsFade)
            var fading = NSColor.clear
            effectiveAppearance.performAsCurrentDrawingAppearance {
                let ink = OfficeKitGlassInk.secondary.usingColorSpace(.sRGB) ?? .white
                fading = ink.withAlphaComponent(ink.alphaComponent * alpha)
            }
            text.addAttribute(.foregroundColor, value: fading, range: NSRange(start..., in: wordsText))
        }
        if words.attributedStringValue != text { words.attributedStringValue = text }
        // Older words leave through a soft edge, not behind an ellipsis.
        if x < -1 {
            wordsMask.frame = wordsClip.bounds
            wordsMask.colors = [CGColor.clear, CGColor.black]
            wordsMask.locations = [0, NSNumber(value: Double(min(1, 22 / max(1, frame.width))))]
            wordsClip.layer?.mask = wordsMask
        } else {
            wordsClip.layer?.mask = nil
        }
    }
}
