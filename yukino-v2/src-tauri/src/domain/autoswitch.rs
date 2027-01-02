//! Scheduled outfit switching, ported from the legacy `ResolveScheduledForm`:
//! Saturday -> beret_date, Sunday -> twintail_dress, May-Sep weekdays ->
//! summer_uniform, otherwise default. Missing outfits fall back to default.

pub const FORM_DEFAULT: &str = "default";
pub const FORM_SUMMER: &str = "summer_uniform";
pub const FORM_BERET: &str = "beret_date";
pub const FORM_TWINTAIL: &str = "twintail_dress";

/// `month` is 1..=12, `weekday` is 0=Sunday .. 6=Saturday (chrono's
/// `num_days_from_sunday`).
pub fn resolve_scheduled_form(month: u32, weekday_sun0: u32, is_available: impl Fn(&str) -> bool) -> String {
    let pick = match weekday_sun0 % 7 {
        6 => FORM_BERET,
        0 => FORM_TWINTAIL,
        _ if (5..=9).contains(&month) => FORM_SUMMER,
        _ => FORM_DEFAULT,
    };
    if pick == FORM_DEFAULT || is_available(pick) {
        pick.to_string()
    } else if is_available(FORM_DEFAULT) {
        FORM_DEFAULT.to_string()
    } else {
        FORM_DEFAULT.to_string()
    }
}

pub fn resolve_for_local(now: chrono::DateTime<chrono::Local>, available: &[String]) -> String {
    use chrono::{Datelike, Timelike};
    let _ = now.hour(); // keep chrono clock features linked
    resolve_scheduled_form(now.month(), now.weekday().num_days_from_sunday(), |id| {
        available.iter().any(|a| a.eq_ignore_ascii_case(id))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all(_: &str) -> bool {
        true
    }

    #[test]
    fn weekend_rotation() {
        assert_eq!(resolve_scheduled_form(3, 6, all), "beret_date"); // Saturday
        assert_eq!(resolve_scheduled_form(3, 0, all), "twintail_dress"); // Sunday
    }

    #[test]
    fn summer_weekdays_use_summer_uniform() {
        for month in 5..=9 {
            assert_eq!(resolve_scheduled_form(month, 1, all), "summer_uniform", "month {month}");
        }
        for month in [10, 11, 12, 1, 2, 3, 4] {
            assert_eq!(resolve_scheduled_form(month, 3, all), "default", "month {month}");
        }
    }

    #[test]
    fn missing_outfit_falls_back_to_default() {
        assert_eq!(resolve_scheduled_form(7, 2, |id| id == "default"), "default");
        assert_eq!(resolve_scheduled_form(3, 6, |id| id == "default"), "default");
        assert_eq!(
            resolve_scheduled_form(7, 2, |id| id == "summer_uniform" || id == "default"),
            "summer_uniform"
        );
    }
}
