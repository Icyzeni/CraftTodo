//! Local-date helpers. The due-date views ("Today", "Upcoming") are about the
//! user's calendar day, not UTC.

use chrono::{Datelike, Duration, Local, NaiveDate};

pub fn today_string() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

/// Parse `YYYY-MM-DD` into a date (None when malformed).
pub fn parse(date: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()
}

/// Human label used by the client-side grouping: 今天 / 明天 / 周几 / 具体日期.
pub fn describe(date: &str) -> String {
    let Some(d) = parse(date) else {
        return date.to_string();
    };
    let today = Local::now().date_naive();
    let delta = (d - today).num_days();
    match delta {
        0 => "今天".into(),
        1 => "明天".into(),
        2..=6 => weekday_cn(d),
        -1 => "昨天".into(),
        _ => format!("{}/{}", d.month(), d.day()),
    }
}

pub fn weekday_cn(d: NaiveDate) -> String {
    ["周一", "周二", "周三", "周四", "周五", "周六", "周日"][d.weekday().num_days_from_monday() as usize]
        .to_string()
}

/// `YYYY-MM-DD` shifted by `days`.
pub fn shift(date: &NaiveDate, days: i64) -> String {
    (*date + Duration::days(days)).format("%Y-%m-%d").to_string()
}
