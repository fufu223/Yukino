//! Streaming sentence splitter for low-latency TTS. Splits on `。？！\n`
//! (plus ASCII `?!`) and keeps closing quotes / consecutive punctuation with
//! the sentence they belong to.

#[derive(Debug, Default)]
pub struct SentenceSplitter {
    buffer: String,
}

fn is_terminator(c: char) -> bool {
    matches!(c, '。' | '？' | '！' | '?' | '!' | '\n')
}

fn is_closer(c: char) -> bool {
    matches!(c, '」' | '』' | '）' | ')' | '】' | '”' | '’' | '"' | '\'' | '〉' | '》')
}

fn is_speakable(text: &str) -> bool {
    text.chars()
        .any(|c| c.is_alphanumeric() || ('\u{3040}'..='\u{30ff}').contains(&c) || ('\u{4e00}'..='\u{9fff}').contains(&c))
}

impl SentenceSplitter {
    pub fn new() -> Self {
        Self::default()
    }

    /// Append a token/chunk and return any complete sentences.
    pub fn push(&mut self, token: &str) -> Vec<String> {
        self.buffer.push_str(token);
        let mut sentences = Vec::new();
        loop {
            let Some(end) = find_boundary(&self.buffer) else { break };
            let sentence: String = self.buffer[..end].trim().to_string();
            self.buffer.drain(..end);
            if !sentence.is_empty() && is_speakable(&sentence) {
                sentences.push(sentence);
            }
        }
        sentences
    }

    /// Flush whatever remains at end-of-stream.
    pub fn flush(&mut self) -> Option<String> {
        let rest = std::mem::take(&mut self.buffer);
        let rest = rest.trim().to_string();
        if rest.is_empty() || !is_speakable(&rest) {
            None
        } else {
            Some(rest)
        }
    }

    pub fn pending(&self) -> &str {
        &self.buffer
    }
}

/// Byte index just past the end of the first complete sentence, if any.
fn find_boundary(text: &str) -> Option<usize> {
    let mut chars = text.char_indices().peekable();
    while let Some((idx, c)) = chars.next() {
        if !is_terminator(c) {
            continue;
        }
        let mut end = idx + c.len_utf8();
        if c == '\n' {
            // Consume leading blank lines but keep the newline as part of the boundary.
            while let Some(&(next_idx, next_c)) = chars.peek() {
                if next_c == '\n' || next_c == '\r' {
                    chars.next();
                    end = next_idx + next_c.len_utf8();
                } else {
                    break;
                }
            }
            if text[..idx].trim().is_empty() {
                // Nothing speakable before the newline; drop it and continue scanning.
                let _ = end;
                // Find next boundary after the newline.
                continue;
            }
            return Some(end);
        }
        // Absorb consecutive terminators (`！？`) and closing quotes (`。」`).
        while let Some(&(next_idx, next_c)) = chars.peek() {
            if is_terminator(next_c) && next_c != '\n' || is_closer(next_c) {
                chars.next();
                end = next_idx + next_c.len_utf8();
            } else {
                break;
            }
        }
        return Some(end);
    }
    None
}

pub fn split_sentences(text: &str) -> Vec<String> {
    let mut splitter = SentenceSplitter::new();
    let mut out = splitter.push(text);
    if let Some(rest) = splitter.flush() {
        out.push(rest);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_japanese_terminators_and_newlines() {
        assert_eq!(
            split_sentences("おはよう。今日はいい天気ね！\n何か用？"),
            vec!["おはよう。", "今日はいい天気ね！", "何か用？"]
        );
    }

    #[test]
    fn keeps_closing_quotes_and_consecutive_punctuation() {
        assert_eq!(
            split_sentences("「本当に？」そう言った。えっ！？\nまさか。"),
            vec!["「本当に？」", "そう言った。", "えっ！？", "まさか。"]
        );
        assert_eq!(split_sentences("『行くわ。』次はあなた。"), vec!["『行くわ。』", "次はあなた。"]);
    }

    #[test]
    fn streams_across_arbitrary_token_boundaries() {
        let tokens = ["……", "少し", "考え", "させて", "。", "もう", "いい", "わ。", "残り"];
        let mut splitter = SentenceSplitter::new();
        let mut out = Vec::new();
        for t in tokens {
            out.extend(splitter.push(t));
        }
        assert_eq!(out, vec!["……少し考えさせて。", "もういいわ。"]);
        assert_eq!(splitter.flush().as_deref(), Some("残り"));
        assert_eq!(splitter.flush(), None);
    }

    #[test]
    fn ignores_punctuation_only_fragments_and_blank_lines() {
        let mut s = SentenceSplitter::new();
        assert!(s.push("\n\n。\n").is_empty());
        assert_eq!(s.push("こんばんは。"), vec!["こんばんは。"]);
        assert_eq!(s.flush(), None);
    }

    #[test]
    fn ascii_question_and_bang_work() {
        assert_eq!(split_sentences("Really? Yes! Done"), vec!["Really?", "Yes!", "Done"]);
    }

    #[test]
    fn ellipsis_alone_does_not_split() {
        assert_eq!(split_sentences("……そう。"), vec!["……そう。"]);
    }
}
