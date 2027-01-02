//! Deterministic polite -> plain Japanese conversion, ported from the legacy
//! `JapanesePlainSpeech` helper. Order of replacements is significant.

const POLITE_FORMS: &[(&str, &str)] = &[
    ("お疲れさまでした", "疲れてたのね"),
    ("お疲れさま", "疲れたでしょ"),
    ("ありがとうございます", "礼なんていらないわ"),
    ("よろしくお願いします", "頼んだわよ"),
    ("おはようございます", "おはよう"),
    ("おやすみなさい", "おやすみ"),
    ("いらっしゃいませ", "来たのね"),
    ("どういたしまして", "別に、礼はいらないわ"),
    ("ごめんなさい", "悪かったわね"),
    ("すみません", "悪かったわね"),
    ("ございます", "ある"),
    ("ないでください", "ないで"),
    ("てください", "なさい"),
    ("ください", "なさい"),
    ("ませんでした", "なかった"),
    ("ていました", "ていた"),
    ("しました", "した"),
    ("いました", "いた"),
    ("けました", "けた"),
    ("めました", "めた"),
    ("ています", "てる"),
    ("でいます", "でいる"),
    ("ません", "ない"),
    ("ましょう", "よう"),
    ("でしたか", "だったの"),
    ("でした", "だった"),
    ("ですか", "なの"),
    ("です", "だ"),
];

const ADJECTIVE_FIXES: &[(&str, &str)] = &[
    ("かっただ", "かった"),
    ("しいだ", "しい"),
    ("ないだ", "ない"),
    ("いいだ", "いい"),
    ("高いだ", "高い"),
    ("安いだ", "安い"),
    ("大きいだ", "大きい"),
    ("小さいだ", "小さい"),
];

const CHINESE_ONLY_CHARS: &[char] = &[
    '了', '吗', '呢', '这', '买', '卖', '们', '谁', '什', '么', '怎', '还', '吧', '啊', '哦', '嗯', '给', '让',
];

const ALLOWED_LATIN_WORDS: &[&str] = &[
    "OK", "NG", "AI", "PC", "TV", "CD", "DVD", "USB", "SNS", "LINE", "BGM", "OP", "ED", "API", "URL", "ID",
];

pub fn to_plain(text: &str) -> String {
    if text.trim().is_empty() {
        return text.to_string();
    }
    let mut s = text.trim().to_string();
    for (from, to) in POLITE_FORMS {
        s = s.replace(from, to);
    }
    for (from, to) in ADJECTIVE_FIXES {
        s = s.replace(from, to);
    }
    s.replace("、。", "。").replace("。。", "。").replace('，', "、")
}

/// True when the translation still contains unallowed Latin words or
/// simplified-Chinese-only characters and should be retried once.
pub fn has_leftovers(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i].is_ascii_alphabetic() {
            let start = i;
            while i < chars.len() && chars[i].is_ascii_alphabetic() {
                i += 1;
            }
            let word: String = chars[start..i].iter().collect();
            if !ALLOWED_LATIN_WORDS.contains(&word.as_str()) {
                return true;
            }
        } else {
            i += 1;
        }
    }
    chars.iter().any(|c| CHINESE_ONLY_CHARS.contains(c))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_polite_japanese_to_plain_like_legacy() {
        let polite = "今日はお疲れさまでした、早めに休息してください。";
        assert_eq!(to_plain(polite), "今日は疲れてたのね、早めに休息しなさい。");
        assert_eq!(to_plain("おはようございます。"), "おはよう。");
        assert_eq!(to_plain("わかりました。"), "わかりました。");
        assert_eq!(to_plain("食べませんでした。"), "食べなかった。");
        assert_eq!(to_plain("そうですね。"), "そうだね。");
    }

    #[test]
    fn adjective_fixes_remove_trailing_da() {
        assert_eq!(to_plain("楽しかっただ。"), "楽しかった。");
        assert_eq!(to_plain("高いだ。"), "高い。");
        assert_eq!(to_plain("大きいだ。"), "大きい。");
    }

    #[test]
    fn punctuation_cleanup() {
        assert_eq!(to_plain("はい、。そう。。"), "はい。そう。");
        assert_eq!(to_plain("A，B"), "A、B");
        assert_eq!(to_plain("   "), "   ");
    }

    #[test]
    fn leftovers_detects_latin_words_and_chinese_chars_but_allows_whitelist() {
        assert!(has_leftovers("これはappleです"));
        assert!(has_leftovers("我了吗"));
        assert!(has_leftovers("OK but also google"));
        assert!(!has_leftovers("OK、AIとPCとTVとSNSとLINEとURLとID。"));
        assert!(!has_leftovers("今日は疲れてたのね。"));
        // Lowercase "ok" is not whitelisted (legacy was case-sensitive).
        assert!(has_leftovers("ok"));
    }
}
