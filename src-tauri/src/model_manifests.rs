// The pinned files of each downloaded speech model. Sizes and SHA-256 values of LFS files come from the
// Hugging Face tree listing at the commit; files kept in git (model.mil, the JSON files) were fetched at
// the commit and hashed. Included by model_download.rs.

/// FluidInference/parakeet-unified-en-0.6b-coreml at d32e972dd4315f1dc3f6be28fb2aab0ab3e80358 (2026-09-25): 14 files, 608,833,304 bytes.
pub const PARAKEET_UNIFIED_EN: PinnedModel = PinnedModel {
    repository: "FluidInference/parakeet-unified-en-0.6b-coreml",
    commit: "d32e972dd4315f1dc3f6be28fb2aab0ab3e80358",
    files: &[
        PinnedFile {
            remote: "parakeet_unified_encoder_streaming_70_7_7_int8.mlmodelc/analytics/coremldata.bin",
            local: "parakeet_unified_encoder_streaming_70_7_7_int8.mlmodelc/analytics/coremldata.bin",
            size: 243,
            sha256: "2e1831ca50902be65664ab7dd1182f0d096eaef387e424b135f8cf896ffcec2e",
        },
        PinnedFile {
            remote: "parakeet_unified_encoder_streaming_70_7_7_int8.mlmodelc/coremldata.bin",
            local: "parakeet_unified_encoder_streaming_70_7_7_int8.mlmodelc/coremldata.bin",
            size: 513,
            sha256: "5f174a7cf6b1a9dd77fb479194f8a286e99d4375b67a86ffc66a42fb36e4d0dc",
        },
        PinnedFile {
            remote: "parakeet_unified_encoder_streaming_70_7_7_int8.mlmodelc/model.mil",
            local: "parakeet_unified_encoder_streaming_70_7_7_int8.mlmodelc/model.mil",
            size: 935_329,
            sha256: "ce508730f3ea72cc8459ac491a8afd3477cee7f88b13d2eb5628ea60eef94f22",
        },
        PinnedFile {
            remote: "parakeet_unified_encoder_streaming_70_7_7_int8.mlmodelc/weights/weight.bin",
            local: "parakeet_unified_encoder_streaming_70_7_7_int8.mlmodelc/weights/weight.bin",
            size: 589_979_840,
            sha256: "f145c8da6226eb2ad1c312d1a44c7757c97b0b941c73725b36b28ff17d12285b",
        },
        PinnedFile {
            remote: "parakeet_unified_decoder.mlmodelc/analytics/coremldata.bin",
            local: "parakeet_unified_decoder.mlmodelc/analytics/coremldata.bin",
            size: 243,
            sha256: "9ae70f6559989f88b856b326e59315798f9f0d08207a19fcc2dd3287a30088a5",
        },
        PinnedFile {
            remote: "parakeet_unified_decoder.mlmodelc/coremldata.bin",
            local: "parakeet_unified_decoder.mlmodelc/coremldata.bin",
            size: 560,
            sha256: "ce99c4488840fc463d59f8d4d6d2a9e8ceae8138ead51e3c265dde4d2ba4a0e9",
        },
        PinnedFile {
            remote: "parakeet_unified_decoder.mlmodelc/model.mil",
            local: "parakeet_unified_decoder.mlmodelc/model.mil",
            size: 13_102,
            sha256: "6e60965b89c93943aa2be2d991c2461108145851fde05e1d048223a32d4cb20d",
        },
        PinnedFile {
            remote: "parakeet_unified_decoder.mlmodelc/weights/weight.bin",
            local: "parakeet_unified_decoder.mlmodelc/weights/weight.bin",
            size: 14_429_952,
            sha256: "96f990461a5986d5e7309ad1a0f36084fbf0f4b28aec35948f8b8d0dcbf8599e",
        },
        PinnedFile {
            remote: "parakeet_unified_joint_decision_single_step.mlmodelc/analytics/coremldata.bin",
            local: "parakeet_unified_joint_decision_single_step.mlmodelc/analytics/coremldata.bin",
            size: 243,
            sha256: "163877ad14af97ec4107cd854fd1c6d336ee5d40ad25a657cc764fb763f452f5",
        },
        PinnedFile {
            remote: "parakeet_unified_joint_decision_single_step.mlmodelc/coremldata.bin",
            local: "parakeet_unified_joint_decision_single_step.mlmodelc/coremldata.bin",
            size: 556,
            sha256: "68a081570a48b52ec9379e153bd56748a5408a50be16767601563f231eaeff03",
        },
        PinnedFile {
            remote: "parakeet_unified_joint_decision_single_step.mlmodelc/model.mil",
            local: "parakeet_unified_joint_decision_single_step.mlmodelc/model.mil",
            size: 9_611,
            sha256: "03c21096090bcd0b71c896c5ae0eb815db31a91c6676f572a7868eee4299abe3",
        },
        PinnedFile {
            remote: "parakeet_unified_joint_decision_single_step.mlmodelc/weights/weight.bin",
            local: "parakeet_unified_joint_decision_single_step.mlmodelc/weights/weight.bin",
            size: 3_446_978,
            sha256: "06831afa6d1beb0c0b10350ebf7886bc37638e951d14e738d7e06fbd2a05012f",
        },
        PinnedFile {
            remote: "metadata.json",
            local: "metadata.json",
            size: 1_046,
            sha256: "2b26a96b76fe1f7a04d3e867f50c75d6ce5dd1650d0dbcd4c35b591b22305f0e",
        },
        PinnedFile {
            remote: "vocab.json",
            local: "vocab.json",
            size: 15_088,
            sha256: "e1a7bff4f5df133c0f4ad47b8e43c96f6bf1865d99126a4c4725ef51d0108bec",
        },
    ],
};

/// FluidInference/qwen3-asr-0.6b-coreml at c081689ec58bcf29c2ef7c474ef78a164bda672b (2026-03-22): 13 files, 1,880,834,670 bytes.
pub const QWEN3_ASR_F32: PinnedModel = PinnedModel {
    repository: "FluidInference/qwen3-asr-0.6b-coreml",
    commit: "c081689ec58bcf29c2ef7c474ef78a164bda672b",
    files: &[
        PinnedFile {
            remote: "f32/qwen3_asr_audio_encoder_v2.mlmodelc/analytics/coremldata.bin",
            local: "qwen3_asr_audio_encoder_v2.mlmodelc/analytics/coremldata.bin",
            size: 243,
            sha256: "279247406b9e8e33dc1c256d4e2b5488b9a183daf9a8314172dac9e6f64b449a",
        },
        PinnedFile {
            remote: "f32/qwen3_asr_audio_encoder_v2.mlmodelc/coremldata.bin",
            local: "qwen3_asr_audio_encoder_v2.mlmodelc/coremldata.bin",
            size: 385,
            sha256: "b319012fd80686a009585fc87f50d7e683bb4da8b5bd14bd506c53e54e5bfb6f",
        },
        PinnedFile {
            remote: "f32/qwen3_asr_audio_encoder_v2.mlmodelc/metadata.json",
            local: "qwen3_asr_audio_encoder_v2.mlmodelc/metadata.json",
            size: 2_088,
            sha256: "fff797c7966cefa7fa68e8400aac81acd0542ceb5cf5eef3bff8faa373cc6840",
        },
        PinnedFile {
            remote: "f32/qwen3_asr_audio_encoder_v2.mlmodelc/model.mil",
            local: "qwen3_asr_audio_encoder_v2.mlmodelc/model.mil",
            size: 726_626,
            sha256: "15bc926f1d77c12307fc94178571b95861b385babfaea6f92e071e544abbb647",
        },
        PinnedFile {
            remote: "f32/qwen3_asr_audio_encoder_v2.mlmodelc/weights/weight.bin",
            local: "qwen3_asr_audio_encoder_v2.mlmodelc/weights/weight.bin",
            size: 372_798_784,
            sha256: "7173c9f195f8fed12354edb5861d041f623ca6dc057dd0f4a3cb436ef38f3141",
        },
        PinnedFile {
            remote: "f32/qwen3_asr_decoder_stateful.mlmodelc/analytics/coremldata.bin",
            local: "qwen3_asr_decoder_stateful.mlmodelc/analytics/coremldata.bin",
            size: 243,
            sha256: "d841f24e1025c7e8a85195697810c8ef1f83028802cd06604dccc5618a30bad5",
        },
        PinnedFile {
            remote: "f32/qwen3_asr_decoder_stateful.mlmodelc/coremldata.bin",
            local: "qwen3_asr_decoder_stateful.mlmodelc/coremldata.bin",
            size: 2_347,
            sha256: "27ca2172ef8a63b6fc6c5105e501de16f2e2d4f4a0ddef9dd8b37cc26d5675e3",
        },
        PinnedFile {
            remote: "f32/qwen3_asr_decoder_stateful.mlmodelc/metadata.json",
            local: "qwen3_asr_decoder_stateful.mlmodelc/metadata.json",
            size: 18_785,
            sha256: "c399f936a465971b6699473aae5644151f33aed9db366de69df5567c7fcab7b0",
        },
        PinnedFile {
            remote: "f32/qwen3_asr_decoder_stateful.mlmodelc/model.mil",
            local: "qwen3_asr_decoder_stateful.mlmodelc/model.mil",
            size: 905_438,
            sha256: "c6a69764d17d411529c4213980dea5a341d456c4087bf70e7baa57cb5179511b",
        },
        PinnedFile {
            remote: "f32/qwen3_asr_decoder_stateful.mlmodelc/weights/weight.bin",
            local: "qwen3_asr_decoder_stateful.mlmodelc/weights/weight.bin",
            size: 1_192_436_160,
            sha256: "c5db920bb9e403b433c8d8dd09ba744f5bb57f8b5dbbc4a07ed37d57e588161d",
        },
        PinnedFile {
            remote: "f32/qwen3_asr_embeddings.bin",
            local: "qwen3_asr_embeddings.bin",
            size: 311_164_936,
            sha256: "dd1da448e68e0ee14a74f024ebfad964f39c9abcd30ac70632796c7ce76de873",
        },
        PinnedFile {
            remote: "f32/metadata.json",
            local: "metadata.json",
            size: 1_802,
            sha256: "a039f49bd774a42f1607abf9d8951334a5e9908a01952b621bccee9d928321c9",
        },
        PinnedFile {
            remote: "f32/vocab.json",
            local: "vocab.json",
            size: 2_776_833,
            sha256: "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910",
        },
    ],
};

/// FluidInference/sensevoice-small-coreml at 74bdbe74b2258f25b5400db72f6cbfbef7c74ded (2026-09-25): 10 files, 239,913,714 bytes.
pub const SENSEVOICE_SMALL_INT8: PinnedModel = PinnedModel {
    repository: "FluidInference/sensevoice-small-coreml",
    commit: "74bdbe74b2258f25b5400db72f6cbfbef7c74ded",
    files: &[
        PinnedFile {
            remote: "SenseVoiceSmall_int8.mlmodelc/analytics/coremldata.bin",
            local: "SenseVoiceSmall_int8.mlmodelc/analytics/coremldata.bin",
            size: 243,
            sha256: "ab5e9ee0d49e1f88838f1c2178cbe58a20dac12b50c4da803a75a54c6229845a",
        },
        PinnedFile {
            remote: "SenseVoiceSmall_int8.mlmodelc/coremldata.bin",
            local: "SenseVoiceSmall_int8.mlmodelc/coremldata.bin",
            size: 436,
            sha256: "55ef1c194e641418817d7d07f6bfbd8032571e800b81264caba37eb63a95335b",
        },
        PinnedFile {
            remote: "SenseVoiceSmall_int8.mlmodelc/model.mil",
            local: "SenseVoiceSmall_int8.mlmodelc/model.mil",
            size: 1_134_696,
            sha256: "015fe7242a15eeb2fc0ca7f908ca3a09a5826b36e7d7f704803c8bbe60c1a148",
        },
        PinnedFile {
            remote: "SenseVoiceSmall_int8.mlmodelc/weights/weight.bin",
            local: "SenseVoiceSmall_int8.mlmodelc/weights/weight.bin",
            size: 235_373_118,
            sha256: "dab122c65d5043cba5b47561d5c1d3a049dd123c662e802d9dbce8fdd0505a38",
        },
        PinnedFile {
            remote: "SenseVoicePreprocessor.mlmodelc/analytics/coremldata.bin",
            local: "SenseVoicePreprocessor.mlmodelc/analytics/coremldata.bin",
            size: 243,
            sha256: "5bdb0b132e48c7e852ec18eeba7e217b6cb7153e6a939ce76b5ed17242e956dd",
        },
        PinnedFile {
            remote: "SenseVoicePreprocessor.mlmodelc/coremldata.bin",
            local: "SenseVoicePreprocessor.mlmodelc/coremldata.bin",
            size: 330,
            sha256: "e64cc73b2a9b01bad799a23874bc20dba3cf3342c23e3f60012c3e884f682944",
        },
        PinnedFile {
            remote: "SenseVoicePreprocessor.mlmodelc/model.mil",
            local: "SenseVoicePreprocessor.mlmodelc/model.mil",
            size: 15_008,
            sha256: "1b9b18be0a35b11165269b1ca071a30af736deb314d8bd82d9540c769137a70e",
        },
        PinnedFile {
            remote: "SenseVoicePreprocessor.mlmodelc/weights/weight.bin",
            local: "SenseVoicePreprocessor.mlmodelc/weights/weight.bin",
            size: 3_037_504,
            sha256: "69c630a115da5e4db36ec41662f0b776c0ef33ec6776d86f8cdaaba022518396",
        },
        PinnedFile {
            remote: "config.json",
            local: "config.json",
            size: 72,
            sha256: "48f765a7762683314caba37d69e995f857d9668cce1c9c5a9a769f71b5049489",
        },
        PinnedFile {
            remote: "vocab.json",
            local: "vocab.json",
            size: 352_064,
            sha256: "a2594fc1474e78973149cba8cd1f603ebed8c39c7decb470631f66e70ce58e97",
        },
    ],
};
