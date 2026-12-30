// TinyASR's language packs: files of github.com/dkaraush/tinyasr at the commit below, with their sizes and SHA-256
// values, each checked against the git blob of that commit. Included by tiny_asr.rs.

pub const COMMIT: &str = "c2e03f26442ab2e4b9e14c3919a85eede2f86d84";

/// The silence detector that is built into the app (vendor/tinyasr/silero_vad.onnx.gz).
pub const SILERO_VAD_SHA256: &str = "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13";

const fn pinned(files: &'static [crate::model_download::PinnedFile]) -> PinnedModel {
    PinnedModel {
        host: crate::model_download::Host::GitHub,
        repository: "dkaraush/tinyasr",
        commit: COMMIT,
        files,
    }
}

/// Every pack OfficeKit offers. A language that is in two packs is listed with the better one.
pub const PACKS: &[Pack] = &[
    Pack {
        inventory_id: "tinyasr:ta-te-kn-ml",
        name: "TinyASR · Tamil, Telugu, Kannada, Malayalam",
        languages: &[("ta", "ta"), ("te", "te"), ("kn", "kn"), ("ml", "ml")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/ta-te-kn-ml.tzf.gz",
            local: "ta-te-kn-ml.tzf.gz",
            size: 38_749_394,
            sha256: "650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:hi-mr-ur",
        name: "TinyASR · Hindi, Marathi, Urdu",
        languages: &[("hi", "hi"), ("mr", "mr"), ("ur", "ur")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/hi-mr-ur.tzf.gz",
            local: "hi-mr-ur.tzf.gz",
            size: 31_845_599,
            sha256: "5f537351717b1770462a9d5b5c073e02a8f861b7610afcf517f7b7127cff3840",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:bn",
        name: "TinyASR · Bengali",
        languages: &[("bn", "bn")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/bn.tzf.gz",
            local: "bn.tzf.gz",
            size: 35_834_382,
            sha256: "acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:gu-bn-pa-si-or-as",
        name: "TinyASR · Gujarati, Punjabi, Odia, Assamese, Sinhala",
        languages: &[("gu", "gu"), ("pa", "pa"), ("or", "or"), ("as", "as"), ("si", "si")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/gu-bn-pa-si-or-as.tzf.gz",
            local: "gu-bn-pa-si-or-as.tzf.gz",
            size: 38_290_793,
            sha256: "5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:en-ru-uk",
        name: "TinyASR · English, Russian, Ukrainian",
        languages: &[("en", "en"), ("ru", "ru"), ("uk", "uk")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/en-ru-uk.tzf.gz",
            local: "en-ru-uk.tzf.gz",
            size: 33_400_935,
            sha256: "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:en-es-it-pt",
        name: "TinyASR · Spanish, Italian, Portuguese",
        languages: &[("es", "es"), ("it", "it"), ("pt", "pt")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/en-es-it-pt.tzf.gz",
            local: "en-es-it-pt.tzf.gz",
            size: 32_201_841,
            sha256: "7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:fr-de",
        name: "TinyASR · French, German",
        languages: &[("fr", "fr"), ("de", "de")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/fr-de.tzf.gz",
            local: "fr-de.tzf.gz",
            size: 32_274_593,
            sha256: "bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:nl-sv-no-da-is-af",
        name: "TinyASR · Dutch, Swedish, Norwegian, Danish, Icelandic, Afrikaans",
        languages: &[("nl", "nl"), ("sv", "sv"), ("nb", "no-Bokmål"), ("nn", "no-Nynorsk"), ("da", "da"), ("is", "is"), ("af", "af")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/nl-sv-no-da-is-af.tzf.gz",
            local: "nl-sv-no-da-is-af.tzf.gz",
            size: 38_278_216,
            sha256: "f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:bg-sr-hr-bs-sl-mk",
        name: "TinyASR · Bulgarian, Serbian, Croatian, Bosnian, Slovenian, Macedonian",
        languages: &[("bg", "bg"), ("sr", "sr"), ("sr-Latn", "sr_latn"), ("hr", "hr"), ("bs", "bs"), ("sl", "sl"), ("mk", "mk")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/bg-sr-hr-bs-sl-mk.tzf.gz",
            local: "bg-sr-hr-bs-sl-mk.tzf.gz",
            size: 36_792_926,
            sha256: "633afa5ce0d5f8395bf340c40d74135e8c688e9039d7a29b2f3793ceb1fe55a9",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:pl-cs-sk",
        name: "TinyASR · Polish, Czech, Slovak",
        languages: &[("pl", "pl"), ("cs", "cs"), ("sk", "sk")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/pl-cs-sk.tzf.gz",
            local: "pl-cs-sk.tzf.gz",
            size: 31_813_790,
            sha256: "571550b959e5214de3d8426db75cf108eda63bb532795200c32f0838fbb91849",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:ro-sq",
        name: "TinyASR · Romanian, Albanian",
        languages: &[("ro", "ro"), ("sq", "sq")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/ro-sq.tzf.gz",
            local: "ro-sq.tzf.gz",
            size: 36_809_390,
            sha256: "3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:hu-fi-et",
        name: "TinyASR · Hungarian, Finnish, Estonian",
        languages: &[("hu", "hu"), ("fi", "fi"), ("et", "et")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/hu-fi-et.tzf.gz",
            local: "hu-fi-et.tzf.gz",
            size: 37_774_766,
            sha256: "1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:lt-lv",
        name: "TinyASR · Lithuanian, Latvian",
        languages: &[("lt", "lt"), ("lv", "lv")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/lt-lv.tzf.gz",
            local: "lt-lv.tzf.gz",
            size: 36_807_639,
            sha256: "908d833e27a77289c20ff114b9567e45836d33eb7b79af037df649906b7d6991",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:el",
        name: "TinyASR · Greek",
        languages: &[("el", "el")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/el.tzf.gz",
            local: "el.tzf.gz",
            size: 35_845_004,
            sha256: "d3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:be",
        name: "TinyASR · Belarusian",
        languages: &[("be", "be")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/be.tzf.gz",
            local: "be.tzf.gz",
            size: 36_771_925,
            sha256: "550c75a2e67f7d9a8f9a294a30d174ea3d4e6823035ce7905581f034c406f744",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:ar",
        name: "TinyASR · Arabic",
        languages: &[("ar", "ar")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/ar.tzf.gz",
            local: "ar.tzf.gz",
            size: 31_288_207,
            sha256: "5fe1ead077de58c3ad899b9ca8f25bf64797872ca8f8a380d41a8ed927e8cbb4",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:he",
        name: "TinyASR · Hebrew",
        languages: &[("he", "he")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/he.tzf.gz",
            local: "he.tzf.gz",
            size: 37_799_563,
            sha256: "dcda824d137c690816796803af6dfccaab82beb3a1d9387e446803b12aa2d365",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:fa",
        name: "TinyASR · Persian",
        languages: &[("fa", "fa")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/fa.tzf.gz",
            local: "fa.tzf.gz",
            size: 35_815_700,
            sha256: "aaec798b1752cac92070a21f76ade1eb5773d118990345006f92891978a81514",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:ku",
        name: "TinyASR · Kurdish",
        languages: &[("ku", "ku-Kurmanji"), ("ckb", "ku-Sorani")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/ku.tzf.gz",
            local: "ku.tzf.gz",
            size: 36_787_172,
            sha256: "9036cad19914bbdef6e57e75632c397bfea8a38fa2c247ac07098deb73e4b04a",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:tr-az",
        name: "TinyASR · Turkish, Azerbaijani",
        languages: &[("tr", "tr"), ("az", "az")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/tr-az.tzf.gz",
            local: "tr-az.tzf.gz",
            size: 31_313_514,
            sha256: "84120b4649fa4d0d44888ef149d03cac9e4cdfd895d3dd17739f07cc63c85f67",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:ka-hy",
        name: "TinyASR · Armenian, Georgian",
        languages: &[("hy", "hy"), ("ka", "ka")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/ka-hy.tzf.gz",
            local: "ka-hy.tzf.gz",
            size: 36_813_389,
            sha256: "28977ea8f4dae34968e1bc8f717dc8c34773fdbad97e5991c4fa369e22e5d73b",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:kk-ky",
        name: "TinyASR · Kazakh, Kyrgyz",
        languages: &[("kk", "kk"), ("ky", "ky")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/kk-ky.tzf.gz",
            local: "kk-ky.tzf.gz",
            size: 37_766_871,
            sha256: "8cebf29c2f128fbbeed46a93681f47303dc80d0418a723671ba56fe2c2da1f06",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:uz",
        name: "TinyASR · Uzbek",
        languages: &[("uz", "uz-Latn"), ("uz-Cyrl", "uz-Cyrl")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/uz.tzf.gz",
            local: "uz.tzf.gz",
            size: 34_192_850,
            sha256: "525696fb30a35ca5adb5615faec55553f451b9c2aa5401b33fa15bec2ae833b6",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:tg",
        name: "TinyASR · Tajik",
        languages: &[("tg", "tg")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/tg.tzf.gz",
            local: "tg.tzf.gz",
            size: 36_742_404,
            sha256: "33eaf337b15c98673606e8865be06aa5847c329aed16fd623ac80cdf46592785",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:tk",
        name: "TinyASR · Turkmen",
        languages: &[("tk", "tk")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/tk.tzf.gz",
            local: "tk.tzf.gz",
            size: 36_778_359,
            sha256: "17c8a03f92f6a80f3d20536fea81b685b8fe801f7b2226c767cf0f27fb27c967",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:tt-ba",
        name: "TinyASR · Tatar, Bashkir",
        languages: &[("tt", "tt"), ("ba", "ba")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/tt-ba.tzf.gz",
            local: "tt-ba.tzf.gz",
            size: 37_754_690,
            sha256: "ef115fb5378a2dfed47504c39383fb64a57561fdc417044e1732a2959b7feb7c",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:mn",
        name: "TinyASR · Mongolian",
        languages: &[("mn", "mn")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/mn.tzf.gz",
            local: "mn.tzf.gz",
            size: 36_715_471,
            sha256: "4ad0c074a4996f2e7de27a96504b5967fb53dc218b1c701c7c7b34d87f50f295",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:zh",
        name: "TinyASR · Chinese",
        languages: &[("zh", "zh-Hans"), ("zh-Hant", "zh-Hant")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/zh.tzf.gz",
            local: "zh.tzf.gz",
            size: 37_248_441,
            sha256: "5c381dab6ed388ac485c957835e3fe0d67edaebf00c98163b0666dabab478eea",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:yue",
        name: "TinyASR · Cantonese",
        languages: &[("yue", "yue")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/yue.tzf.gz",
            local: "yue.tzf.gz",
            size: 39_728_127,
            sha256: "8e7cce5aed5c546930259bb7f0eb5073b72194c2a403775b5b30e00c32fec29e",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:ja",
        name: "TinyASR · Japanese",
        languages: &[("ja", "ja")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/ja.tzf.gz",
            local: "ja.tzf.gz",
            size: 38_764_152,
            sha256: "a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:ko",
        name: "TinyASR · Korean",
        languages: &[("ko", "ko")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/ko.tzf.gz",
            local: "ko.tzf.gz",
            size: 37_771_646,
            sha256: "90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:vi",
        name: "TinyASR · Vietnamese",
        languages: &[("vi", "vi")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/vi.tzf.gz",
            local: "vi.tzf.gz",
            size: 36_794_081,
            sha256: "3181dd5e2382c447fb09e204b90dd43f5cf93d44dab32ee20bb2b162cee139bb",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:th-lo",
        name: "TinyASR · Thai, Lao",
        languages: &[("th", "th"), ("lo", "lo")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/th-lo.tzf.gz",
            local: "th-lo.tzf.gz",
            size: 36_804_890,
            sha256: "eb8454822468b5d6b84846cd51ad92b1714278d435cefb818f8b43de68916e5c",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:en-km",
        name: "TinyASR · Khmer",
        languages: &[("km", "km")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/en-km.tzf.gz",
            local: "en-km.tzf.gz",
            size: 30_127_841,
            sha256: "3c967ecf85208ef859f8610084df306b844f01a82f072aeda1413f960774d590",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:my",
        name: "TinyASR · Burmese",
        languages: &[("my", "my")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/my.tzf.gz",
            local: "my.tzf.gz",
            size: 35_838_550,
            sha256: "d0deec7b8c745e5f66424c3b98e745d300b0c5f881372a040216dfcbdffda7ce",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:id-ms",
        name: "TinyASR · Indonesian, Malay",
        languages: &[("id", "id"), ("ms", "ms")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/id-ms.tzf.gz",
            local: "id-ms.tzf.gz",
            size: 31_307_751,
            sha256: "6182c427226c7ac59e92690fb86cde8414eba8ecb41af1d048bfb19d0e552756",
        }]),
    },
    Pack {
        inventory_id: "tinyasr:am",
        name: "TinyASR · Amharic",
        languages: &[("am", "am")],
        files: pinned(&[crate::model_download::PinnedFile {
            remote: "models/am.tzf.gz",
            local: "am.tzf.gz",
            size: 36_730_123,
            sha256: "51a75b6df8bdc1b1d220015c5a9849499dfe63b8e1c59b7e9d4fa5777f6bb827",
        }]),
    },
];
