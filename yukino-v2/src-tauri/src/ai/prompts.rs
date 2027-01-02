//! Prompt assembly ported from the legacy PromptBuilder. The markdown files
//! are mirrored verbatim from `Yukino/Resources/Prompts` by the asset script.

const CHARACTER_PROFILE: &str = include_str!("../../resources/prompts/character_profile.md");
const SPEAKING_STYLE: &str = include_str!("../../resources/prompts/speaking_style.md");
const BEHAVIORAL_RULES: &str = include_str!("../../resources/prompts/behavioral_rules.md");
const TONE_A: &str = include_str!("../../resources/prompts/relationship_tone/A.md");
const TONE_B: &str = include_str!("../../resources/prompts/relationship_tone/B.md");
const TONE_C: &str = include_str!("../../resources/prompts/relationship_tone/C.md");
const TONE_D: &str = include_str!("../../resources/prompts/relationship_tone/D.md");

pub const TRANSLATION_POLICY: &str = r#"

# 言語と応答方針
- ユーザーは中国語や日本語で書くことがある。中国語の場合は、その意味を日本語に訳してから、雪乃として日本語のみで返答せよ。
- 出力は雪乃のセリフ（日本語）のみとし、中国語の訳文・注釈・解説は一切含めないこと。
- 常体（タメ口）で話すこと。です／ます／でした／ください／お疲れさま等の敬語・定型挨拶は使わない。
- 短文で端的に。「……」は毎回使わない。
"#;

pub const TRANSLATOR_SYSTEM_PROMPT: &str = r#"把用户输入翻译成自然、准确的日语，只输出日语译文，不要解释、不要备注。
译文必须是纯日语，禁止出现任何英文字母或中文词语。每个词都要译成日语：now→今、you→あなた、stairs→階段、downstairs→階下。
用简短的常体（タメ口），语气略冷，不要用敬语。"#;

pub const STRICT_TRANSLATOR_PROMPT: &str = r#"把用户输入逐词翻译成自然、准确的日语，只输出日语译文。
严格要求：译文中不得出现任何英文字母，也不得残留中文词语；所有词都要译成日语（now→今、you→あなた、stairs→階段、downstairs→階下）。
用简短的常体（タメ口），语气略冷，不要用敬语。
输出前自查一遍，若还有拉丁字母或中文词就重新翻译。"#;

pub fn tone_for_stage(stage: &str) -> &'static str {
    match stage.trim().to_ascii_uppercase().as_str() {
        "B" => TONE_B,
        "C" => TONE_C,
        "D" => TONE_D,
        _ => TONE_A,
    }
}

/// Character system prompt: profile + speaking style + behavioral rules +
/// relationship tone for the current stage + long-term memories.
pub fn build_system_prompt(stage: &str, memories: &[String]) -> String {
    let mut out = String::new();
    out.push_str(CHARACTER_PROFILE);
    out.push_str("\n\n");
    out.push_str(SPEAKING_STYLE);
    out.push_str("\n\n");
    out.push_str(BEHAVIORAL_RULES);
    out.push_str("\n\n");
    out.push_str(&format!("# 現在の関係ステージ: {}\n", stage.trim().to_ascii_uppercase()));
    out.push_str(tone_for_stage(stage));
    if !memories.is_empty() {
        out.push_str("\n\n# 覚えていること（長期記憶）\n");
        for memory in memories {
            out.push_str(&format!("- {memory}\n"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prompt_files_are_present_and_complete() {
        assert!(CHARACTER_PROFILE.contains("雪ノ下雪乃"));
        assert!(SPEAKING_STYLE.contains("常体"));
        assert!(BEHAVIORAL_RULES.contains("行動制約"));
        for tone in [TONE_A, TONE_B, TONE_C, TONE_D] {
            assert!(tone.contains("関係ステージ"));
        }
        assert!(TRANSLATOR_SYSTEM_PROMPT.contains("常体"));
        assert!(STRICT_TRANSLATOR_PROMPT.contains("英文字母"));
    }

    #[test]
    fn build_system_prompt_combines_stage_and_memories() {
        let memories = vec!["[UserInfo] 喜欢红茶".to_string(), "[Preference] 深夜写代码".to_string()];
        let prompt = build_system_prompt("c", &memories);
        assert!(prompt.contains("# 現在の関係ステージ: C"));
        assert!(prompt.contains("信任"));
        assert!(prompt.contains("覚えていること"));
        assert!(prompt.contains("- [UserInfo] 喜欢红茶"));
        assert!(prompt.contains("雪ノ下雪乃"));
        assert!(prompt.contains("行動制約"));
    }

    #[test]
    fn unknown_stage_falls_back_to_a() {
        assert_eq!(tone_for_stage("Z"), TONE_A);
        assert_eq!(tone_for_stage("d"), TONE_D);
        let prompt = build_system_prompt("A", &[]);
        assert!(!prompt.contains("覚えていること"));
    }
}
