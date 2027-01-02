export interface RubySegment {
  base: string;
  reading: string;
}

export interface VoiceItem {
  file: string;
  label: string;
  tag: string;
  jp: string;
  ruby: RubySegment[];
  cn: string;
  durationMs: number;
}

export interface FormLine {
  jp: string;
  ruby: RubySegment[];
  cn: string;
}

export interface FormItem {
  id: string;
  label: string;
  short: string;
  description: string;
  snow: boolean;
  lines: FormLine[];
}

export interface AppShot {
  key: string;
  label: string;
  src: string;
  alt: string;
  caption: string;
}

export interface SurvivalFeature {
  title: string;
  description: string;
}

export interface CommandTab {
  key: string;
  label: string;
  shellLabel: string;
  commands: { comment?: string; text: string }[];
  copyText: string;
}

export const REPO_URL = "https://github.com/fufu223/Yukino";
export const DOCS_URL =
  "https://github.com/fufu223/Yukino/blob/feat/yukino-v2-commercial/yukino-v2/README.md";

export const VOICES: VoiceItem[] = [
  {
    "file": "greet_1.wav",
    "label": "初见问候",
    "tag": "GREET",
    "jp": "……何か用ですか？",
    "ruby": [
      {
        "base": "……",
        "reading": ""
      },
      {
        "base": "何",
        "reading": "なに"
      },
      {
        "base": "か",
        "reading": ""
      },
      {
        "base": "用",
        "reading": "よう"
      },
      {
        "base": "ですか？",
        "reading": ""
      }
    ],
    "cn": "……有什么事吗？",
    "durationMs": 1540
  },
  {
    "file": "tea_1.wav",
    "label": "泡好红茶",
    "tag": "TEA BREAK",
    "jp": "紅茶が入ったわ。熱いうちにどうぞ。",
    "ruby": [
      {
        "base": "紅茶",
        "reading": "こうちゃ"
      },
      {
        "base": "が",
        "reading": ""
      },
      {
        "base": "入っ",
        "reading": "はいっ"
      },
      {
        "base": "たわ。",
        "reading": ""
      },
      {
        "base": "熱い",
        "reading": "あつい"
      },
      {
        "base": "うちにどうぞ。",
        "reading": ""
      }
    ],
    "cn": "红茶泡好了。趁热喝吧。",
    "durationMs": 3200
  },
  {
    "file": "book_1.wav",
    "label": "一起读书",
    "tag": "READING",
    "jp": "この本、一緒に読んでみる？",
    "ruby": [
      {
        "base": "この",
        "reading": ""
      },
      {
        "base": "本",
        "reading": "ほん"
      },
      {
        "base": "、",
        "reading": ""
      },
      {
        "base": "一緒",
        "reading": "いっしょ"
      },
      {
        "base": "に",
        "reading": ""
      },
      {
        "base": "読ん",
        "reading": "よん"
      },
      {
        "base": "でみる？",
        "reading": ""
      }
    ],
    "cn": "这本书，要一起读读看吗？",
    "durationMs": 2193
  },
  {
    "file": "head_1.wav",
    "label": "摸头回应",
    "tag": "HEAD PAT",
    "jp": "……もう少しだけ、なら。",
    "ruby": [
      {
        "base": "……",
        "reading": ""
      },
      {
        "base": "もう少し",
        "reading": "もうすこし"
      },
      {
        "base": "だけ、なら。",
        "reading": ""
      }
    ],
    "cn": "……如果只是再一会儿的话。",
    "durationMs": 2980
  },
  {
    "file": "happy_1.wav",
    "label": "难得夸赞",
    "tag": "HAPPY",
    "jp": "……悪くないわね。",
    "ruby": [
      {
        "base": "……",
        "reading": ""
      },
      {
        "base": "悪く",
        "reading": "わるく"
      },
      {
        "base": "ないわね。",
        "reading": ""
      }
    ],
    "cn": "……还不错嘛。",
    "durationMs": 2297
  },
  {
    "file": "start_night.wav",
    "label": "深夜关心",
    "tag": "NIGHT",
    "jp": "こんばんは。……まだ起きてるの？",
    "ruby": [
      {
        "base": "こんばんは。……まだ",
        "reading": ""
      },
      {
        "base": "起き",
        "reading": "おき"
      },
      {
        "base": "てるの？",
        "reading": ""
      }
    ],
    "cn": "晚上好。……还没睡吗？",
    "durationMs": 3820
  }
];

export const FORMS: FormItem[] = [
  {
    "id": "default",
    "label": "默认 · 冬服西装",
    "short": "冬服西装",
    "description": "经典校服，雪乃的日常姿态。",
    "snow": true,
    "lines": [
      {
        "jp": "……用があるなら、手短に済ませてちょうだい。",
        "ruby": [
          {
            "base": "……",
            "reading": ""
          },
          {
            "base": "用",
            "reading": "よう"
          },
          {
            "base": "があるなら、",
            "reading": ""
          },
          {
            "base": "手短",
            "reading": "てみじか"
          },
          {
            "base": "に",
            "reading": ""
          },
          {
            "base": "済ませ",
            "reading": "すませ"
          },
          {
            "base": "てちょうだい。",
            "reading": ""
          }
        ],
        "cn": "……有事的话，就请简短地说完。"
      },
      {
        "jp": "魚を与えるんじゃなくて、釣り方を教えるだけよ。",
        "ruby": [
          {
            "base": "魚",
            "reading": "さかな"
          },
          {
            "base": "を",
            "reading": ""
          },
          {
            "base": "与える",
            "reading": "あたえる"
          },
          {
            "base": "んじゃなくて、",
            "reading": ""
          },
          {
            "base": "釣り",
            "reading": "つり"
          },
          {
            "base": "方",
            "reading": "かた"
          },
          {
            "base": "を",
            "reading": ""
          },
          {
            "base": "教える",
            "reading": "おしえる"
          },
          {
            "base": "だけよ。",
            "reading": ""
          }
        ],
        "cn": "不是给你鱼，只是教你钓鱼的方法罢了。"
      },
      {
        "jp": "……静かでいいわね。読書にはちょうどいいわ。",
        "ruby": [
          {
            "base": "……",
            "reading": ""
          },
          {
            "base": "静か",
            "reading": "しずか"
          },
          {
            "base": "でいいわね。",
            "reading": ""
          },
          {
            "base": "読書",
            "reading": "どくしょ"
          },
          {
            "base": "にはちょうどいいわ。",
            "reading": ""
          }
        ],
        "cn": "……安静些真好。正适合读书。"
      }
    ]
  },
  {
    "id": "summer_uniform",
    "label": "夏季校服",
    "short": "夏季校服",
    "description": "五到九月的清爽夏装。",
    "snow": false,
    "lines": [
      {
        "jp": "暑いからって、だらしない格好しないで。",
        "ruby": [
          {
            "base": "暑い",
            "reading": "あつい"
          },
          {
            "base": "からって、だらしない",
            "reading": ""
          },
          {
            "base": "格好",
            "reading": "かっこう"
          },
          {
            "base": "しないで。",
            "reading": ""
          }
        ],
        "cn": "别因为天热就穿得邋里邋遢的。"
      },
      {
        "jp": "……アイスティー、淹れたわ。あなたも飲む？",
        "ruby": [
          {
            "base": "……アイスティー、淹れたわ。あなたも",
            "reading": ""
          },
          {
            "base": "飲む",
            "reading": "のむ"
          },
          {
            "base": "？",
            "reading": ""
          }
        ],
        "cn": "……冰红茶泡好了。你也要喝吗？"
      },
      {
        "jp": "夏は少し苦手なの。……日差しが強すぎるわ。",
        "ruby": [
          {
            "base": "夏",
            "reading": "なつ"
          },
          {
            "base": "は",
            "reading": ""
          },
          {
            "base": "少し",
            "reading": "すこし"
          },
          {
            "base": "苦手",
            "reading": "にがて"
          },
          {
            "base": "なの。……",
            "reading": ""
          },
          {
            "base": "日差し",
            "reading": "ひざし"
          },
          {
            "base": "が",
            "reading": ""
          },
          {
            "base": "強",
            "reading": "つよ"
          },
          {
            "base": "すぎるわ。",
            "reading": ""
          }
        ],
        "cn": "我不太擅长夏天。……阳光太强烈了。"
      }
    ]
  },
  {
    "id": "winter_shirt",
    "label": "冬季白衬衫",
    "short": "冬季白衫",
    "description": "脱下外套后的轻便冬装。",
    "snow": true,
    "lines": [
      {
        "jp": "ブレザーがないと、少し動きやすいわね。",
        "ruby": [
          {
            "base": "ブレザーがないと、",
            "reading": ""
          },
          {
            "base": "少し",
            "reading": "すこし"
          },
          {
            "base": "動き",
            "reading": "うごき"
          },
          {
            "base": "やすいわね。",
            "reading": ""
          }
        ],
        "cn": "不穿西装外套，行动起来倒是轻松些。"
      },
      {
        "jp": "……まだ資料が終わってないの。邪魔しないで。",
        "ruby": [
          {
            "base": "……まだ",
            "reading": ""
          },
          {
            "base": "資料",
            "reading": "しりょう"
          },
          {
            "base": "が",
            "reading": ""
          },
          {
            "base": "終わっ",
            "reading": "おわっ"
          },
          {
            "base": "てないの。",
            "reading": ""
          },
          {
            "base": "邪魔",
            "reading": "じゃま"
          },
          {
            "base": "しないで。",
            "reading": ""
          }
        ],
        "cn": "……资料还没做完。别打扰我。"
      },
      {
        "jp": "手伝うって言うなら、……そっち、頼める？",
        "ruby": [
          {
            "base": "手伝う",
            "reading": "てつだう"
          },
          {
            "base": "って",
            "reading": ""
          },
          {
            "base": "言う",
            "reading": "いう"
          },
          {
            "base": "なら、……そっち、",
            "reading": ""
          },
          {
            "base": "頼める",
            "reading": "たのめる"
          },
          {
            "base": "？",
            "reading": ""
          }
        ],
        "cn": "如果说要帮忙的话，……那边，能拜托你吗？"
      }
    ]
  },
  {
    "id": "sweater_vest",
    "label": "浅蓝针织背心",
    "short": "针织背心",
    "description": "微凉日子里的温柔叠穿。",
    "snow": true,
    "lines": [
      {
        "jp": "少し冷えてきたわね。……風邪、引かないでよ。",
        "ruby": [
          {
            "base": "少し",
            "reading": "すこし"
          },
          {
            "base": "冷え",
            "reading": "ひえ"
          },
          {
            "base": "てきたわね。……",
            "reading": ""
          },
          {
            "base": "風邪",
            "reading": "かぜ"
          },
          {
            "base": "、",
            "reading": ""
          },
          {
            "base": "引か",
            "reading": "ひか"
          },
          {
            "base": "ないでよ。",
            "reading": ""
          }
        ],
        "cn": "有点冷起来了呢。……别感冒了。"
      },
      {
        "jp": "このベスト、意外と悪くないわね。",
        "ruby": [
          {
            "base": "このベスト、",
            "reading": ""
          },
          {
            "base": "意外と",
            "reading": "いがいと"
          },
          {
            "base": "悪く",
            "reading": "わるく"
          },
          {
            "base": "ないわね。",
            "reading": ""
          }
        ],
        "cn": "这件背心，意外地还不错。"
      },
      {
        "jp": "……温かい紅茶、淹れ直すわ。待ってて。",
        "ruby": [
          {
            "base": "……",
            "reading": ""
          },
          {
            "base": "温かい",
            "reading": "あたたかい"
          },
          {
            "base": "紅茶",
            "reading": "こうちゃ"
          },
          {
            "base": "、淹れ",
            "reading": ""
          },
          {
            "base": "直す",
            "reading": "なおす"
          },
          {
            "base": "わ。",
            "reading": ""
          },
          {
            "base": "待っ",
            "reading": "まっ"
          },
          {
            "base": "てて。",
            "reading": ""
          }
        ],
        "cn": "……我去重新泡壶热红茶。等一下。"
      }
    ]
  },
  {
    "id": "twintail_dress",
    "label": "双马尾连衣裙",
    "short": "双马尾裙",
    "description": "周日的双马尾与轻快裙摆。",
    "snow": false,
    "lines": [
      {
        "jp": "……何よ。この髪型、そんなにおかしい？",
        "ruby": [
          {
            "base": "……",
            "reading": ""
          },
          {
            "base": "何",
            "reading": "なに"
          },
          {
            "base": "よ。この",
            "reading": ""
          },
          {
            "base": "髪型",
            "reading": "かみがた"
          },
          {
            "base": "、そんなにおかしい？",
            "reading": ""
          }
        ],
        "cn": "……干嘛。这个发型，有那么奇怪吗？"
      },
      {
        "jp": "買い物に付き合ってるだけよ。……勘違いしないで。",
        "ruby": [
          {
            "base": "買い物",
            "reading": "かいもの"
          },
          {
            "base": "に",
            "reading": ""
          },
          {
            "base": "付き合っ",
            "reading": "つきあっ"
          },
          {
            "base": "てるだけよ。……",
            "reading": ""
          },
          {
            "base": "勘違い",
            "reading": "かんちがい"
          },
          {
            "base": "しないで。",
            "reading": ""
          }
        ],
        "cn": "只是陪你买东西而已。……别误会了。"
      },
      {
        "jp": "……あ、パンさん。……べ、別に欲しくなんかないわよ。",
        "ruby": [
          {
            "base": "……あ、パンさん。……べ、",
            "reading": ""
          },
          {
            "base": "別に",
            "reading": "べつに"
          },
          {
            "base": "欲しく",
            "reading": "ほしく"
          },
          {
            "base": "なんかないわよ。",
            "reading": ""
          }
        ],
        "cn": "……啊，潘先生。……才、才没有想要呢。"
      }
    ]
  },
  {
    "id": "apron",
    "label": "烹饪围裙",
    "short": "烹饪围裙",
    "description": "厨房里的认真侧影。",
    "snow": false,
    "lines": [
      {
        "jp": "料理は段取りが大事なの。……ちゃんと見てて。",
        "ruby": [
          {
            "base": "料理",
            "reading": "りょうり"
          },
          {
            "base": "は",
            "reading": ""
          },
          {
            "base": "段取り",
            "reading": "だんどり"
          },
          {
            "base": "が",
            "reading": ""
          },
          {
            "base": "大事",
            "reading": "だいじ"
          },
          {
            "base": "なの。……ちゃんと",
            "reading": ""
          },
          {
            "base": "見",
            "reading": "み"
          },
          {
            "base": "てて。",
            "reading": ""
          }
        ],
        "cn": "做菜讲究的是步骤安排。……好好看着。"
      },
      {
        "jp": "……味見？ 手を洗ってからにしなさい。",
        "ruby": [
          {
            "base": "……",
            "reading": ""
          },
          {
            "base": "味見",
            "reading": "あじみ"
          },
          {
            "base": "？ ",
            "reading": ""
          },
          {
            "base": "手",
            "reading": "て"
          },
          {
            "base": "を",
            "reading": ""
          },
          {
            "base": "洗っ",
            "reading": "あらっ"
          },
          {
            "base": "てからにしなさい。",
            "reading": ""
          }
        ],
        "cn": "……试味道？先把双手洗干净再说。"
      },
      {
        "jp": "焦げてなんかないわ。……ちょっと、香ばしいだけよ。",
        "ruby": [
          {
            "base": "焦げ",
            "reading": "こげ"
          },
          {
            "base": "てなんかないわ。……ちょっと、",
            "reading": ""
          },
          {
            "base": "香ばしい",
            "reading": "こうばしい"
          },
          {
            "base": "だけよ。",
            "reading": ""
          }
        ],
        "cn": "才没有烧焦。……只是稍微有点焦香而已。"
      }
    ]
  },
  {
    "id": "burgundy_knit",
    "label": "酒红针织裙",
    "short": "酒红针织",
    "description": "居家时分的松弛暖意。",
    "snow": true,
    "lines": [
      {
        "jp": "家にいる時くらい、少し気を抜いてもいいでしょ。",
        "ruby": [
          {
            "base": "家",
            "reading": "いえ"
          },
          {
            "base": "にいる",
            "reading": ""
          },
          {
            "base": "時",
            "reading": "とき"
          },
          {
            "base": "くらい、",
            "reading": ""
          },
          {
            "base": "少し",
            "reading": "すこし"
          },
          {
            "base": "気",
            "reading": "き"
          },
          {
            "base": "を",
            "reading": ""
          },
          {
            "base": "抜い",
            "reading": "ぬい"
          },
          {
            "base": "てもいいでしょ。",
            "reading": ""
          }
        ],
        "cn": "在家里的时候，稍微放松一点也没关系吧。"
      },
      {
        "jp": "……こんな日は、猫とゆっくり過ごしたいわね。",
        "ruby": [
          {
            "base": "……こんな",
            "reading": ""
          },
          {
            "base": "日",
            "reading": "ひ"
          },
          {
            "base": "は、",
            "reading": ""
          },
          {
            "base": "猫",
            "reading": "ねこ"
          },
          {
            "base": "とゆっくり",
            "reading": ""
          },
          {
            "base": "過ごし",
            "reading": "すごし"
          },
          {
            "base": "たいわね。",
            "reading": ""
          }
        ],
        "cn": "……这种日子，真想和猫一起悠闲地度过呢。"
      },
      {
        "jp": "急ぐ用事もないんでしょ？ ……もう少し、いてもいいわよ。",
        "ruby": [
          {
            "base": "急ぐ",
            "reading": "いそぐ"
          },
          {
            "base": "用事",
            "reading": "ようじ"
          },
          {
            "base": "もないんでしょ？ ……",
            "reading": ""
          },
          {
            "base": "もう少し",
            "reading": "もうすこし"
          },
          {
            "base": "、いてもいいわよ。",
            "reading": ""
          }
        ],
        "cn": "也没什么急事吧？……再待一会儿也可以哦。"
      }
    ]
  },
  {
    "id": "orange_tshirt",
    "label": "高马尾橘色T恤",
    "short": "运动T恤",
    "description": "运动系高马尾，活力满格。",
    "snow": false,
    "lines": [
      {
        "jp": "髪をまとめると、ずいぶん楽ね。",
        "ruby": [
          {
            "base": "髪",
            "reading": "かみ"
          },
          {
            "base": "をまとめると、ずいぶん",
            "reading": ""
          },
          {
            "base": "楽",
            "reading": "らく"
          },
          {
            "base": "ね。",
            "reading": ""
          }
        ],
        "cn": "把头发扎起来，真是轻松不少。"
      },
      {
        "jp": "……どこ見てるのよ。視線が気持ち悪いわ。",
        "ruby": [
          {
            "base": "……どこ",
            "reading": ""
          },
          {
            "base": "見",
            "reading": "み"
          },
          {
            "base": "てるのよ。",
            "reading": ""
          },
          {
            "base": "視線",
            "reading": "しせん"
          },
          {
            "base": "が",
            "reading": ""
          },
          {
            "base": "気持ち",
            "reading": "きもち"
          },
          {
            "base": "悪い",
            "reading": "わるい"
          },
          {
            "base": "わ。",
            "reading": ""
          }
        ],
        "cn": "……你在看哪里啊。视线真让人不舒服。"
      },
      {
        "jp": "たまには体を動かすのも、悪くないわね。",
        "ruby": [
          {
            "base": "たまには",
            "reading": ""
          },
          {
            "base": "体",
            "reading": "からだ"
          },
          {
            "base": "を",
            "reading": ""
          },
          {
            "base": "動かす",
            "reading": "うごかす"
          },
          {
            "base": "のも、",
            "reading": ""
          },
          {
            "base": "悪く",
            "reading": "わるく"
          },
          {
            "base": "ないわね。",
            "reading": ""
          }
        ],
        "cn": "偶尔活动活动身体，也不错呢。"
      }
    ]
  },
  {
    "id": "tuxedo",
    "label": "高马尾燕尾服",
    "short": "燕尾礼服",
    "description": "舞会准备的利落礼服。",
    "snow": false,
    "lines": [
      {
        "jp": "……似合ってる？ 当然よ、誰だと思ってるの。",
        "ruby": [
          {
            "base": "……",
            "reading": ""
          },
          {
            "base": "似合っ",
            "reading": "にあっ"
          },
          {
            "base": "てる？ ",
            "reading": ""
          },
          {
            "base": "当然",
            "reading": "とうぜん"
          },
          {
            "base": "よ、",
            "reading": ""
          },
          {
            "base": "誰",
            "reading": "だれ"
          },
          {
            "base": "だと",
            "reading": ""
          },
          {
            "base": "思っ",
            "reading": "おもっ"
          },
          {
            "base": "てるの。",
            "reading": ""
          }
        ],
        "cn": "……合适吗？当然，你以为我是谁。"
      },
      {
        "jp": "プロムの準備、……私に任せておけば大丈夫よ。",
        "ruby": [
          {
            "base": "プロムの",
            "reading": ""
          },
          {
            "base": "準備",
            "reading": "じゅんび"
          },
          {
            "base": "、……",
            "reading": ""
          },
          {
            "base": "私",
            "reading": "わたし"
          },
          {
            "base": "に",
            "reading": ""
          },
          {
            "base": "任せ",
            "reading": "まかせ"
          },
          {
            "base": "ておけば",
            "reading": ""
          },
          {
            "base": "大丈夫",
            "reading": "だいじょうぶ"
          },
          {
            "base": "よ。",
            "reading": ""
          }
        ],
        "cn": "舞会的准备，……交给我就没问题。"
      },
      {
        "jp": "……変な目で見ないで。ただの衣装よ。",
        "ruby": [
          {
            "base": "……",
            "reading": ""
          },
          {
            "base": "変",
            "reading": "へん"
          },
          {
            "base": "な",
            "reading": ""
          },
          {
            "base": "目",
            "reading": "め"
          },
          {
            "base": "で",
            "reading": ""
          },
          {
            "base": "見",
            "reading": "み"
          },
          {
            "base": "ないで。ただの",
            "reading": ""
          },
          {
            "base": "衣装",
            "reading": "いしょう"
          },
          {
            "base": "よ。",
            "reading": ""
          }
        ],
        "cn": "……别用奇怪的眼神看。只是演出服而已。"
      }
    ]
  },
  {
    "id": "beret_date",
    "label": "白色贝雷帽约会服",
    "short": "贝雷约会",
    "description": "周六的特别约会装扮。",
    "snow": true,
    "lines": [
      {
        "jp": "……待った？ 今日は少し、楽しみだったの。",
        "ruby": [
          {
            "base": "……",
            "reading": ""
          },
          {
            "base": "待っ",
            "reading": "まっ"
          },
          {
            "base": "た？ ",
            "reading": ""
          },
          {
            "base": "今日",
            "reading": "きょう"
          },
          {
            "base": "は",
            "reading": ""
          },
          {
            "base": "少し",
            "reading": "すこし"
          },
          {
            "base": "、",
            "reading": ""
          },
          {
            "base": "楽しみ",
            "reading": "たのしみ"
          },
          {
            "base": "だったの。",
            "reading": ""
          }
        ],
        "cn": "……等很久了吗？今天稍微有点期待呢。"
      },
      {
        "jp": "……あなたの人生、私にくれる？",
        "ruby": [
          {
            "base": "……あなたの",
            "reading": ""
          },
          {
            "base": "人生",
            "reading": "じんせい"
          },
          {
            "base": "、",
            "reading": ""
          },
          {
            "base": "私",
            "reading": "わたし"
          },
          {
            "base": "にくれる？",
            "reading": ""
          }
        ],
        "cn": "……你的人生，愿意交给我吗？"
      },
      {
        "jp": "こうして並んで歩くのも、……悪くないわね。",
        "ruby": [
          {
            "base": "こうして",
            "reading": ""
          },
          {
            "base": "並ん",
            "reading": "ならん"
          },
          {
            "base": "で",
            "reading": ""
          },
          {
            "base": "歩く",
            "reading": "あるく"
          },
          {
            "base": "のも、……",
            "reading": ""
          },
          {
            "base": "悪く",
            "reading": "わるく"
          },
          {
            "base": "ないわね。",
            "reading": ""
          }
        ],
        "cn": "像这样并肩走着，……也不错呢。"
      }
    ]
  }
];

export const APP_SHOTS: AppShot[] = [
  {
    key: "relationship",
    label: "羁绊",
    src: "./images/app/cdp-panel-relationship.png",
    alt: "Yukino v2 羁绊与专注界面实机截图：四维关系分与陪伴事件记录",
    caption: "四维羁绊与专注陪伴 2.0，完成计时自动累计关系分。",
  },
  {
    key: "memories",
    label: "记忆",
    src: "./images/app/cdp-panel-memories.png",
    alt: "Yukino v2 长期记忆本界面实机截图",
    caption: "长期记忆本仅保存在本地 SQLite，对话时自动检索注入上下文。",
  },
  {
    key: "wardrobe",
    label: "衣橱",
    src: "./images/app/cdp-panel-wardrobe.png",
    alt: "Yukino v2 十套衣橱界面实机截图",
    caption: "支持按季节与双休日自动换装，可切换 2D 立绘 / Live2D / VRM 渲染。",
  },
  {
    key: "settings",
    label: "设置",
    src: "./images/app/cdp-panel-settings.png",
    alt: "Yukino v2 API 与语音设置实机截图",
    caption: "OpenAI 兼容接口 + Win32 DPAPI 加密存储，Edge-TTS 与 GPT-SoVITS 双引擎。",
  },
  {
    key: "quickask",
    label: "头顶直聊",
    src: "./images/app/cdp-quick-ask.png",
    alt: "Yukino v2 Alt+Space 头顶微型直聊输入胶囊实机截图",
    caption: "Alt+Space 唤起头顶无焦点输入胶囊，不开大窗也能流式对话。",
  },
];

export const SURVIVAL_FEATURES: SurvivalFeature[] = [
  {
    title: "像素级透明穿透",
    description: "透明区域点击直达下层窗口，支持 Alt+Shift+P 一键强制全窗穿透。",
  },
  {
    title: "全屏自动退场",
    description: "打游戏、看电影或演示 PPT 时自动淡出隐藏，退出全屏后轻盈恢复。",
  },
  {
    title: "边缘半身探头",
    description: "贴近屏幕左右边缘吸附隐藏，鼠标靠近 60px 时悄悄探头张望。",
  },
  {
    title: "60fps 物理与视线",
    description: "30Hz 全局光标注视、拖拽倾角 -14°~+14° 与二阶弹簧落地回弹。",
  },
];

export const STACK_PILLS: string[] = [
  "Tauri 2",
  "Rust 1.94+",
  "React 19",
  "PixiJS 8",
  "Live2D / VRM",
  "GPT-SoVITS",
];

export const COMMAND_TABS: CommandTab[] = [
  {
    key: "dev",
    label: "快速启动",
    shellLabel: "Windows PowerShell — yukino-v2",
    commands: [
      { text: "git clone https://github.com/fufu223/Yukino.git" },
      { text: "cd Yukino/yukino-v2" },
      { text: "pnpm install" },
      { text: "pnpm tauri dev" },
    ],
    copyText: [
      "git clone https://github.com/fufu223/Yukino.git",
      "cd Yukino/yukino-v2",
      "pnpm install",
      "pnpm tauri dev",
    ].join("\n"),
  },
  {
    key: "build",
    label: "构建发布",
    shellLabel: "Windows PowerShell — Release Build",
    commands: [
      { comment: "# 生成图集、缩略图与 voiceCatalog.json", text: "pnpm assets" },
      { comment: "# 构建 NSIS 安装包（无联网环境可加 --no-bundle）", text: "pnpm tauri build" },
    ],
    copyText: ["pnpm assets", "pnpm tauri build"].join("\n"),
  },
  {
    key: "test",
    label: "回归验证",
    shellLabel: "Windows PowerShell — Typecheck & Tests",
    commands: [
      { text: "pnpm typecheck" },
      { text: "pnpm test" },
      { comment: "# Rust 侧 108 项单元测试", text: "cargo test --manifest-path src-tauri/Cargo.toml --lib" },
    ],
    copyText: [
      "pnpm typecheck",
      "pnpm test",
      "cargo test --manifest-path src-tauri/Cargo.toml --lib",
    ].join("\n"),
  },
];
