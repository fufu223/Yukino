//! Pure window geometry: multi-monitor clamping, edge docking, overlay layout.
//! All coordinates are physical screen pixels unless explicitly marked logical.
use serde::{Deserialize, Serialize};

pub const PET_BASE_WIDTH: f64 = 180.0;
pub const PET_BASE_HEIGHT: f64 = 200.0;
pub const MIN_SCALE: f64 = 0.75;
pub const MAX_SCALE: f64 = 2.0;
pub const DOCK_TRIGGER_PX: i32 = 18;
pub const PEEK_TRIGGER_PX: i32 = 60;
/// Fraction of the pet window that stays visible while docked.
pub const DOCK_VISIBLE_RATIO: f64 = 0.55;
pub const OVERLAY_TOP_RESERVE: f64 = 360.0;
pub const OVERLAY_BOTTOM_RESERVE: f64 = 180.0;
pub const OVERLAY_SIDE_PAD: f64 = 80.0;
pub const OVERLAY_MIN_WIDTH: f64 = 420.0;
/// Minimum visible overlap (px) for a saved position to count as on-screen.
pub const MIN_VISIBLE_PX: i32 = 48;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn new(left: i32, top: i32, width: i32, height: i32) -> Self {
        Self { left, top, right: left + width, bottom: top + height }
    }

    pub fn from_edges(left: i32, top: i32, right: i32, bottom: i32) -> Self {
        Self { left, top, right, bottom }
    }

    pub fn width(&self) -> i32 {
        (self.right - self.left).max(0)
    }

    pub fn height(&self) -> i32 {
        (self.bottom - self.top).max(0)
    }

    pub fn center(&self) -> (i32, i32) {
        (self.left + self.width() / 2, self.top + self.height() / 2)
    }

    pub fn overlap(&self, other: &Rect) -> (i32, i32) {
        let w = (self.right.min(other.right) - self.left.max(other.left)).max(0);
        let h = (self.bottom.min(other.bottom) - self.top.max(other.top)).max(0);
        (w, h)
    }

    pub fn contains(&self, x: i32, y: i32) -> bool {
        x >= self.left && x < self.right && y >= self.top && y < self.bottom
    }

    pub fn clamp_point(&self, x: i32, y: i32) -> (i32, i32) {
        (x.clamp(self.left, self.right), y.clamp(self.top, self.bottom))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DockEdge {
    Left,
    Right,
}

impl DockEdge {
    pub fn as_str(self) -> &'static str {
        match self {
            DockEdge::Left => "left",
            DockEdge::Right => "right",
        }
    }

    pub fn from_str(value: &str) -> Option<Self> {
        match value {
            "left" => Some(DockEdge::Left),
            "right" => Some(DockEdge::Right),
            _ => None,
        }
    }
}

/// Logical pet window size in DIPs for a scale in `0.75..=2.0`.
pub fn pet_logical_size(scale: f64) -> (f64, f64) {
    let scale = scale.clamp(MIN_SCALE, MAX_SCALE);
    (PET_BASE_WIDTH * scale, PET_BASE_HEIGHT * scale)
}

/// Default pet position: bottom-right of the primary work area with margin.
pub fn default_pet_position(primary_work: Rect, pet_size: (i32, i32), margin: i32) -> (i32, i32) {
    let (w, h) = pet_size;
    let x = primary_work.right - w - margin;
    let y = primary_work.bottom - h - margin;
    (
        x.clamp(primary_work.left, primary_work.right.saturating_sub(w).max(primary_work.left)),
        y.clamp(primary_work.top, primary_work.bottom.saturating_sub(h).max(primary_work.top)),
    )
}

/// Validate a saved position against all current work areas.
/// * If it overlaps some monitor enough to be usable, clamp it fully inside
///   that monitor's work area.
/// * Otherwise (monitor removed / resolution changed) fall back to the
///   primary work area's bottom-right corner.
pub fn clamp_pet_position(
    saved: Option<(i32, i32)>,
    pet_size: (i32, i32),
    work_areas: &[Rect],
    primary_work: Rect,
    margin: i32,
) -> (i32, i32) {
    let Some((left, top)) = saved else {
        return default_pet_position(primary_work, pet_size, margin);
    };
    let candidate = Rect::new(left, top, pet_size.0, pet_size.1);
    let mut best: Option<(i64, Rect)> = None;
    for area in work_areas {
        let (ow, oh) = candidate.overlap(area);
        let usable = ow >= MIN_VISIBLE_PX.min(pet_size.0) && oh >= MIN_VISIBLE_PX.min(pet_size.1);
        if !usable {
            continue;
        }
        let score = ow as i64 * oh as i64;
        if best.map(|(s, _)| score > s).unwrap_or(true) {
            best = Some((score, *area));
        }
    }
    match best {
        Some((_, area)) => clamp_inside(&candidate, area),
        None => default_pet_position(primary_work, pet_size, margin),
    }
}

/// Clamp a window rect fully inside `area` (keeps top-left if the window is
/// larger than the work area).
pub fn clamp_inside(rect: &Rect, area: Rect) -> (i32, i32) {
    let max_left = area.right.saturating_sub(rect.width()).max(area.left);
    let max_top = area.bottom.saturating_sub(rect.height()).max(area.top);
    (rect.left.clamp(area.left, max_left), rect.top.clamp(area.top, max_top))
}

/// Decide whether a released pet should dock to the left or right screen edge.
pub fn snap_edge(pet: Rect, work: Rect, threshold: i32) -> Option<DockEdge> {
    let dl = pet.left - work.left;
    let dr = work.right - pet.right;
    if dl <= threshold && dl <= dr {
        Some(DockEdge::Left)
    } else if dr <= threshold {
        Some(DockEdge::Right)
    } else {
        None
    }
}

/// Window position while docked: only `DOCK_VISIBLE_RATIO` of the pet peeks
/// out from the screen edge.
pub fn docked_position(edge: DockEdge, work: Rect, pet_w: i32, pet_h: i32, desired_top: i32) -> (i32, i32) {
    let y = desired_top.clamp(work.top, work.bottom.saturating_sub(pet_h).max(work.top));
    let hidden = ((1.0 - DOCK_VISIBLE_RATIO) * pet_w as f64).round() as i32;
    let x = match edge {
        DockEdge::Left => work.left - hidden,
        DockEdge::Right => work.right - pet_w + hidden,
    };
    (x, y)
}

/// Window position while peeking out after the cursor approaches the edge.
pub fn peek_position(edge: DockEdge, work: Rect, pet_w: i32, pet_h: i32, desired_top: i32) -> (i32, i32) {
    let y = desired_top.clamp(work.top, work.bottom.saturating_sub(pet_h).max(work.top));
    let x = match edge {
        DockEdge::Left => work.left + 2,
        DockEdge::Right => work.right - pet_w - 2,
    };
    (x, y)
}

/// Cursor proximity test for docked peek (within 60px of the edge, near the
/// pet vertically).
pub fn edge_peek_near(edge: DockEdge, cursor: (i32, i32), work: Rect, pet_top: i32, pet_h: i32) -> bool {
    let vertical = cursor.1 >= pet_top - PEEK_TRIGGER_PX
        && cursor.1 <= pet_top + pet_h + PEEK_TRIGGER_PX;
    if !vertical {
        return false;
    }
    match edge {
        DockEdge::Left => cursor.0 <= work.left + PEEK_TRIGGER_PX,
        DockEdge::Right => cursor.0 >= work.right - PEEK_TRIGGER_PX,
    }
}

/// Overlay window rect (physical px) + anchor (logical CSS px within overlay).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OverlayLayout {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub scale: f64,
    pub logical_width: f64,
    pub logical_height: f64,
    pub anchor_x: f64,
    pub anchor_y: f64,
    pub anchor_width: f64,
    pub anchor_height: f64,
    /// Screen-space pet rect, physical px (used for debugging/diagnostics).
    pub pet_left: i32,
    pub pet_top: i32,
    pub pet_width: i32,
    pub pet_height: i32,
    pub work_left: i32,
    pub work_top: i32,
    pub work_right: i32,
    pub work_bottom: i32,
}

/// Position the transparent overlay window around the pet, clamped to the
/// work area. The frontend receives the pet anchor in CSS pixels so the bubble
/// can flip above/below and the dock can align even near screen edges.
pub fn compute_overlay_layout(pet: Rect, work: Rect, dpi_scale: f64) -> OverlayLayout {
    let dpi_scale = if dpi_scale.is_finite() && dpi_scale > 0.25 { dpi_scale } else { 1.0 };
    let pet_logical_w = pet.width() as f64 / dpi_scale;
    let pet_logical_h = pet.height() as f64 / dpi_scale;
    let logical_w = OVERLAY_MIN_WIDTH.max(pet_logical_w + OVERLAY_SIDE_PAD * 2.0);
    let logical_h = pet_logical_h + OVERLAY_TOP_RESERVE + OVERLAY_BOTTOM_RESERVE;
    let width = (logical_w * dpi_scale).round() as i32;
    let height = (logical_h * dpi_scale).round() as i32;

    let desired_x = pet.left + pet.width() / 2 - width / 2;
    let desired_y = pet.top - (OVERLAY_TOP_RESERVE * dpi_scale).round() as i32;
    let (x, y) = if work.width() >= width && work.height() >= height {
        (
            desired_x.clamp(work.left, work.right - width),
            desired_y.clamp(work.top, work.bottom - height),
        )
    } else {
        (
            desired_x.clamp(work.left, (work.right - width).max(work.left)),
            desired_y.clamp(work.top, (work.bottom - height).max(work.top)),
        )
    };

    OverlayLayout {
        x,
        y,
        width,
        height,
        scale: dpi_scale,
        logical_width: logical_w,
        logical_height: logical_h,
        anchor_x: (pet.left - x) as f64 / dpi_scale,
        anchor_y: (pet.top - y) as f64 / dpi_scale,
        anchor_width: pet.width() as f64 / dpi_scale,
        anchor_height: pet.height() as f64 / dpi_scale,
        pet_left: pet.left,
        pet_top: pet.top,
        pet_width: pet.width(),
        pet_height: pet.height(),
        work_left: work.left,
        work_top: work.top,
        work_right: work.right,
        work_bottom: work.bottom,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn work(l: i32, t: i32, w: i32, h: i32) -> Rect {
        Rect::new(l, t, w, h)
    }

    #[test]
    fn default_position_is_bottom_right_of_primary() {
        let primary = work(0, 0, 1920, 1040);
        let pos = default_pet_position(primary, (180, 200), 36);
        assert_eq!(pos, (1920 - 180 - 36, 1040 - 200 - 36));
    }

    #[test]
    fn saved_position_inside_monitor_is_preserved() {
        let primary = work(0, 0, 1920, 1040);
        let pos = clamp_pet_position(Some((500, 300)), (180, 200), &[primary], primary, 36);
        assert_eq!(pos, (500, 300));
    }

    #[test]
    fn saved_position_on_removed_secondary_falls_back_to_primary_bottom_right() {
        let primary = work(0, 0, 1920, 1040);
        let secondary = work(1920, 0, 2560, 1400);
        // Saved on the secondary, then the secondary is unplugged.
        let pos = clamp_pet_position(Some((3000, 500)), (180, 200), &[primary], primary, 36);
        assert_eq!(pos, (1920 - 180 - 36, 1040 - 200 - 36));
        // While the secondary is attached, the same position stays put.
        let pos = clamp_pet_position(Some((3000, 500)), (180, 200), &[primary, secondary], primary, 36);
        assert_eq!(pos, (3000, 500));
    }

    #[test]
    fn partially_offscreen_position_is_clamped_into_nearest_work_area() {
        let primary = work(0, 0, 1920, 1040);
        // Barely visible corner (<48px overlap): treated as lost and moved to
        // the primary bottom-right default.
        let pos = clamp_pet_position(Some((1900, 1030)), (180, 200), &[primary], primary, 36);
        assert_eq!(pos, (1920 - 180 - 36, 1040 - 200 - 36));
        // Enough overlap to be usable: clamped fully inside the work area.
        let pos = clamp_pet_position(Some((1820, 940)), (180, 200), &[primary], primary, 36);
        assert_eq!(pos, (1920 - 180, 1040 - 200));
        let pos = clamp_pet_position(Some((-100, 300)), (180, 200), &[primary], primary, 36);
        assert_eq!(pos, (0, 300));
    }

    #[test]
    fn negative_coordinate_secondary_monitor_is_supported() {
        let primary = work(0, 0, 1920, 1040);
        let left = work(-1920, 0, 1920, 1040);
        let pos = clamp_pet_position(Some((-500, 200)), (180, 200), &[primary, left], primary, 36);
        assert_eq!(pos, (-500, 200));
        let pos = clamp_pet_position(Some((-1920 - 50, 200)), (180, 200), &[primary, left], primary, 36);
        assert_eq!(pos, (-1920, 200));
    }

    #[test]
    fn snap_detects_edges_within_18px_only() {
        let area = work(0, 0, 1920, 1040);
        assert_eq!(snap_edge(Rect::new(10, 300, 180, 200), area, DOCK_TRIGGER_PX), Some(DockEdge::Left));
        assert_eq!(snap_edge(Rect::new(18, 300, 180, 200), area, DOCK_TRIGGER_PX), Some(DockEdge::Left));
        assert_eq!(snap_edge(Rect::new(19, 300, 180, 200), area, DOCK_TRIGGER_PX), None);
        assert_eq!(snap_edge(Rect::new(1920 - 180 - 12, 300, 180, 200), area, DOCK_TRIGGER_PX), Some(DockEdge::Right));
        assert_eq!(snap_edge(Rect::new(1920 - 180 - 30, 300, 180, 200), area, DOCK_TRIGGER_PX), None);
    }

    #[test]
    fn docked_window_hides_45_percent_and_peek_slides_back() {
        let area = work(0, 0, 1920, 1040);
        let (x, y) = docked_position(DockEdge::Left, area, 180, 200, 400);
        assert_eq!(x, -81); // 45% of 180 hidden
        assert_eq!(y, 400);
        let (x, _) = peek_position(DockEdge::Left, area, 180, 200, 400);
        assert_eq!(x, 2);
        let (x, _) = docked_position(DockEdge::Right, area, 180, 200, 400);
        assert_eq!(x, 1920 - 180 + 81);
        let (x, _) = peek_position(DockEdge::Right, area, 180, 200, 400);
        assert_eq!(x, 1920 - 180 - 2);
        // Vertical clamp keeps the pet inside the work area.
        let (_, y) = docked_position(DockEdge::Left, area, 180, 200, 2000);
        assert_eq!(y, 840);
    }

    #[test]
    fn edge_peek_triggers_within_60px_and_vertical_band() {
        let area = work(0, 0, 1920, 1040);
        assert!(edge_peek_near(DockEdge::Left, (30, 500), area, 400, 200));
        assert!(edge_peek_near(DockEdge::Left, (60, 500), area, 400, 200));
        assert!(!edge_peek_near(DockEdge::Left, (61, 500), area, 400, 200));
        assert!(!edge_peek_near(DockEdge::Left, (30, 900), area, 400, 200));
        assert!(edge_peek_near(DockEdge::Right, (1900, 500), area, 400, 200));
        assert!(!edge_peek_near(DockEdge::Right, (1859, 500), area, 400, 200));
    }

    #[test]
    fn overlay_layout_centers_bubble_reserve_above_pet() {
        let area = work(0, 0, 1920, 1040);
        let pet = Rect::new(1000, 600, 180, 200);
        let layout = compute_overlay_layout(pet, area, 1.0);
        assert_eq!(layout.width, 420);
        assert_eq!(layout.height, 200 + 360 + 180);
        assert_eq!(layout.x, 1000 + 90 - 210);
        assert_eq!(layout.y, 600 - 360);
        assert!((layout.anchor_x - 120.0).abs() < 1e-6);
        assert!((layout.anchor_y - 360.0).abs() < 1e-6);
        assert_eq!(layout.anchor_width, 180.0);
    }

    #[test]
    fn overlay_layout_clamps_near_top_and_keeps_anchor_consistent() {
        let area = work(0, 0, 1920, 1040);
        let pet = Rect::new(40, 20, 180, 200);
        let layout = compute_overlay_layout(pet, area, 1.0);
        assert_eq!(layout.y, 0, "overlay cannot go above the work area");
        assert_eq!(layout.x, 0, "overlay clamped to left work edge");
        assert!((layout.anchor_x - 40.0).abs() < 1e-6);
        assert!((layout.anchor_y - 20.0).abs() < 1e-6);
    }

    #[test]
    fn overlay_layout_scales_with_dpi_and_pet_scale() {
        let area = work(0, 0, 2560, 1440);
        let pet = Rect::new(1200, 800, 360, 400); // 180x200 logical at 200% pet scale, 100% DPI
        let layout = compute_overlay_layout(pet, area, 1.0);
        assert_eq!(layout.width, 520);
        assert_eq!(layout.height, 400 + 540);
        assert_eq!(layout.anchor_width, 360.0);
        // 150% DPI: physical sizes grow, logical anchor stays in CSS px.
        let pet2 = Rect::new(1200, 800, 540, 600);
        let layout2 = compute_overlay_layout(pet2, area, 1.5);
        assert_eq!(layout2.width, 780);
        assert_eq!(layout2.anchor_width, 360.0);
        assert_eq!(layout2.anchor_height, 400.0);
        assert_eq!(layout2.logical_width, 520.0);
    }

    #[test]
    fn pet_logical_size_clamps_scale() {
        assert_eq!(pet_logical_size(0.5), (180.0 * 0.75, 200.0 * 0.75));
        assert_eq!(pet_logical_size(3.0), (360.0, 400.0));
        assert_eq!(pet_logical_size(1.0), (180.0, 200.0));
    }
}
