/**
 * Checkers Royale 2.0 — Exact 197 Countries List (Alphabetical by English Name)
 * Includes local offline SVG flag mapping (flags/{lowercase_code}.svg) and translations
 * across all 10 supported game languages (en, ar, es, fr, de, pt, ru, zh, ja, ko).
 * Excludes non-sovereign territories (no HK, MO, GL, PR); includes TW, XK, PS, VA.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CheckersCountries = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const COUNTRIES = [
  {
    "code": "AF",
    "en": "Afghanistan",
    "names": {
      "en": "Afghanistan",
      "ar": "أفغانستان",
      "es": "Afganistán",
      "fr": "Afghanistan",
      "de": "Afghanistan",
      "pt": "Afeganistão",
      "ru": "Афганистан",
      "zh": "阿富汗",
      "ja": "アフガニスタン",
      "ko": "아프가니스탄"
    }
  },
  {
    "code": "AL",
    "en": "Albania",
    "names": {
      "en": "Albania",
      "ar": "ألبانيا",
      "es": "Albania",
      "fr": "Albanie",
      "de": "Albanien",
      "pt": "Albânia",
      "ru": "Албания",
      "zh": "阿尔巴尼亚",
      "ja": "アルバニア",
      "ko": "알바니아"
    }
  },
  {
    "code": "DZ",
    "en": "Algeria",
    "names": {
      "en": "Algeria",
      "ar": "الجزائر",
      "es": "Argelia",
      "fr": "Algérie",
      "de": "Algerien",
      "pt": "Argélia",
      "ru": "Алжир",
      "zh": "阿尔及利亚",
      "ja": "アルジェリア",
      "ko": "알제리"
    }
  },
  {
    "code": "AD",
    "en": "Andorra",
    "names": {
      "en": "Andorra",
      "ar": "أندورا",
      "es": "Andorra",
      "fr": "Andorre",
      "de": "Andorra",
      "pt": "Andorra",
      "ru": "Андорра",
      "zh": "安道尔",
      "ja": "アンドラ",
      "ko": "안도라"
    }
  },
  {
    "code": "AO",
    "en": "Angola",
    "names": {
      "en": "Angola",
      "ar": "أنغولا",
      "es": "Angola",
      "fr": "Angola",
      "de": "Angola",
      "pt": "Angola",
      "ru": "Ангола",
      "zh": "安哥拉",
      "ja": "アンゴラ",
      "ko": "앙골라"
    }
  },
  {
    "code": "AG",
    "en": "Antigua and Barbuda",
    "names": {
      "en": "Antigua and Barbuda",
      "ar": "أنتيغوا وبربودا",
      "es": "Antigua y Barbuda",
      "fr": "Antigua-et-Barbuda",
      "de": "Antigua und Barbuda",
      "pt": "Antígua e Barbuda",
      "ru": "Антигуа и Барбуда",
      "zh": "安提瓜和巴布达",
      "ja": "アンティグア・バーブーダ",
      "ko": "앤티가 바부다"
    }
  },
  {
    "code": "AR",
    "en": "Argentina",
    "names": {
      "en": "Argentina",
      "ar": "الأرجنتين",
      "es": "Argentina",
      "fr": "Argentine",
      "de": "Argentinien",
      "pt": "Argentina",
      "ru": "Аргентина",
      "zh": "阿根廷",
      "ja": "アルゼンチン",
      "ko": "아르헨티나"
    }
  },
  {
    "code": "AM",
    "en": "Armenia",
    "names": {
      "en": "Armenia",
      "ar": "أرمينيا",
      "es": "Armenia",
      "fr": "Arménie",
      "de": "Armenien",
      "pt": "Armênia",
      "ru": "Армения",
      "zh": "亚美尼亚",
      "ja": "アルメニア",
      "ko": "아르메니아"
    }
  },
  {
    "code": "AU",
    "en": "Australia",
    "names": {
      "en": "Australia",
      "ar": "أستراليا",
      "es": "Australia",
      "fr": "Australie",
      "de": "Australien",
      "pt": "Austrália",
      "ru": "Австралия",
      "zh": "澳大利亚",
      "ja": "オーストラリア",
      "ko": "오스트레일리아"
    }
  },
  {
    "code": "AT",
    "en": "Austria",
    "names": {
      "en": "Austria",
      "ar": "النمسا",
      "es": "Austria",
      "fr": "Autriche",
      "de": "Österreich",
      "pt": "Áustria",
      "ru": "Австрия",
      "zh": "奥地利",
      "ja": "オーストリア",
      "ko": "오스트리아"
    }
  },
  {
    "code": "AZ",
    "en": "Azerbaijan",
    "names": {
      "en": "Azerbaijan",
      "ar": "أذربيجان",
      "es": "Azerbaiyán",
      "fr": "Azerbaïdjan",
      "de": "Aserbaidschan",
      "pt": "Azerbaijão",
      "ru": "Азербайджан",
      "zh": "阿塞拜疆",
      "ja": "アゼルバイジャン",
      "ko": "아제르바이잔"
    }
  },
  {
    "code": "BS",
    "en": "Bahamas",
    "names": {
      "en": "Bahamas",
      "ar": "جزر البهاما",
      "es": "Bahamas",
      "fr": "Bahamas",
      "de": "Bahamas",
      "pt": "Bahamas",
      "ru": "Багамы",
      "zh": "巴哈马",
      "ja": "バハマ",
      "ko": "바하마"
    }
  },
  {
    "code": "BH",
    "en": "Bahrain",
    "names": {
      "en": "Bahrain",
      "ar": "البحرين",
      "es": "Baréin",
      "fr": "Bahreïn",
      "de": "Bahrain",
      "pt": "Barein",
      "ru": "Бахрейн",
      "zh": "巴林",
      "ja": "バーレーン",
      "ko": "바레인"
    }
  },
  {
    "code": "BD",
    "en": "Bangladesh",
    "names": {
      "en": "Bangladesh",
      "ar": "بنغلاديش",
      "es": "Bangladés",
      "fr": "Bangladesh",
      "de": "Bangladesch",
      "pt": "Bangladesh",
      "ru": "Бангладеш",
      "zh": "孟加拉国",
      "ja": "バングラデシュ",
      "ko": "방글라데시"
    }
  },
  {
    "code": "BB",
    "en": "Barbados",
    "names": {
      "en": "Barbados",
      "ar": "بربادوس",
      "es": "Barbados",
      "fr": "Barbade",
      "de": "Barbados",
      "pt": "Barbados",
      "ru": "Барбадос",
      "zh": "巴巴多斯",
      "ja": "バルバドス",
      "ko": "바베이도스"
    }
  },
  {
    "code": "BY",
    "en": "Belarus",
    "names": {
      "en": "Belarus",
      "ar": "بيلاروس",
      "es": "Bielorrusia",
      "fr": "Biélorussie",
      "de": "Belarus",
      "pt": "Bielorrússia",
      "ru": "Беларусь",
      "zh": "白俄罗斯",
      "ja": "ベラルーシ",
      "ko": "벨라루스"
    }
  },
  {
    "code": "BE",
    "en": "Belgium",
    "names": {
      "en": "Belgium",
      "ar": "بلجيكا",
      "es": "Bélgica",
      "fr": "Belgique",
      "de": "Belgien",
      "pt": "Bélgica",
      "ru": "Бельгия",
      "zh": "比利时",
      "ja": "ベルギー",
      "ko": "벨기에"
    }
  },
  {
    "code": "BZ",
    "en": "Belize",
    "names": {
      "en": "Belize",
      "ar": "بليز",
      "es": "Belice",
      "fr": "Belize",
      "de": "Belize",
      "pt": "Belize",
      "ru": "Белиз",
      "zh": "伯利兹",
      "ja": "ベリーズ",
      "ko": "벨리즈"
    }
  },
  {
    "code": "BJ",
    "en": "Benin",
    "names": {
      "en": "Benin",
      "ar": "بنين",
      "es": "Benín",
      "fr": "Bénin",
      "de": "Benin",
      "pt": "Benin",
      "ru": "Бенин",
      "zh": "贝宁",
      "ja": "ベナン",
      "ko": "베냉"
    }
  },
  {
    "code": "BT",
    "en": "Bhutan",
    "names": {
      "en": "Bhutan",
      "ar": "بوتان",
      "es": "Bután",
      "fr": "Bhoutan",
      "de": "Bhutan",
      "pt": "Butão",
      "ru": "Бутан",
      "zh": "不丹",
      "ja": "ブータン",
      "ko": "부탄"
    }
  },
  {
    "code": "BO",
    "en": "Bolivia",
    "names": {
      "en": "Bolivia",
      "ar": "بوليفيا",
      "es": "Bolivia",
      "fr": "Bolivie",
      "de": "Bolivien",
      "pt": "Bolívia",
      "ru": "Боливия",
      "zh": "玻利维亚",
      "ja": "ボリビア",
      "ko": "볼리비아"
    }
  },
  {
    "code": "BA",
    "en": "Bosnia and Herzegovina",
    "names": {
      "en": "Bosnia and Herzegovina",
      "ar": "البوسنة والهرسك",
      "es": "Bosnia y Herzegovina",
      "fr": "Bosnie-Herzégovine",
      "de": "Bosnien und Herzegowina",
      "pt": "Bósnia e Herzegovina",
      "ru": "Босния и Герцеговина",
      "zh": "波斯尼亚和黑塞哥维那",
      "ja": "ボスニア・ヘルツェゴビナ",
      "ko": "보스니아 헤르체고비나"
    }
  },
  {
    "code": "BW",
    "en": "Botswana",
    "names": {
      "en": "Botswana",
      "ar": "بوتسوانا",
      "es": "Botsuana",
      "fr": "Botswana",
      "de": "Botsuana",
      "pt": "Botsuana",
      "ru": "Ботсвана",
      "zh": "博茨瓦纳",
      "ja": "ボツワナ",
      "ko": "보츠와나"
    }
  },
  {
    "code": "BR",
    "en": "Brazil",
    "names": {
      "en": "Brazil",
      "ar": "البرازيل",
      "es": "Brasil",
      "fr": "Brésil",
      "de": "Brasilien",
      "pt": "Brasil",
      "ru": "Бразилия",
      "zh": "巴西",
      "ja": "ブラジル",
      "ko": "브라질"
    }
  },
  {
    "code": "BN",
    "en": "Brunei",
    "names": {
      "en": "Brunei",
      "ar": "بروناي",
      "es": "Brunéi",
      "fr": "Brunei",
      "de": "Brunei Darussalam",
      "pt": "Brunei",
      "ru": "Бруней",
      "zh": "文莱",
      "ja": "ブルネイ",
      "ko": "브루나이"
    }
  },
  {
    "code": "BG",
    "en": "Bulgaria",
    "names": {
      "en": "Bulgaria",
      "ar": "بلغاريا",
      "es": "Bulgaria",
      "fr": "Bulgarie",
      "de": "Bulgarien",
      "pt": "Bulgária",
      "ru": "Болгария",
      "zh": "保加利亚",
      "ja": "ブルガリア",
      "ko": "불가리아"
    }
  },
  {
    "code": "BF",
    "en": "Burkina Faso",
    "names": {
      "en": "Burkina Faso",
      "ar": "بوركينا فاسو",
      "es": "Burkina Faso",
      "fr": "Burkina Faso",
      "de": "Burkina Faso",
      "pt": "Burquina Faso",
      "ru": "Буркина-Фасо",
      "zh": "布基纳法索",
      "ja": "ブルキナファソ",
      "ko": "부르키나파소"
    }
  },
  {
    "code": "BI",
    "en": "Burundi",
    "names": {
      "en": "Burundi",
      "ar": "بوروندي",
      "es": "Burundi",
      "fr": "Burundi",
      "de": "Burundi",
      "pt": "Burundi",
      "ru": "Бурунди",
      "zh": "布隆迪",
      "ja": "ブルンジ",
      "ko": "부룬디"
    }
  },
  {
    "code": "CV",
    "en": "Cabo Verde",
    "names": {
      "en": "Cabo Verde",
      "ar": "الرأس الأخضر",
      "es": "Cabo Verde",
      "fr": "Cap-Vert",
      "de": "Cabo Verde",
      "pt": "Cabo Verde",
      "ru": "Кабо-Верде",
      "zh": "佛得角",
      "ja": "カーボベルデ",
      "ko": "카보베르데"
    }
  },
  {
    "code": "KH",
    "en": "Cambodia",
    "names": {
      "en": "Cambodia",
      "ar": "كمبوديا",
      "es": "Camboya",
      "fr": "Cambodge",
      "de": "Kambodscha",
      "pt": "Camboja",
      "ru": "Камбоджа",
      "zh": "柬埔寨",
      "ja": "カンボジア",
      "ko": "캄보디아"
    }
  },
  {
    "code": "CM",
    "en": "Cameroon",
    "names": {
      "en": "Cameroon",
      "ar": "الكاميرون",
      "es": "Camerún",
      "fr": "Cameroun",
      "de": "Kamerun",
      "pt": "Camarões",
      "ru": "Камерун",
      "zh": "喀麦隆",
      "ja": "カメルーン",
      "ko": "카메룬"
    }
  },
  {
    "code": "CA",
    "en": "Canada",
    "names": {
      "en": "Canada",
      "ar": "كندا",
      "es": "Canadá",
      "fr": "Canada",
      "de": "Kanada",
      "pt": "Canadá",
      "ru": "Канада",
      "zh": "加拿大",
      "ja": "カナダ",
      "ko": "캐나다"
    }
  },
  {
    "code": "CF",
    "en": "Central African Republic",
    "names": {
      "en": "Central African Republic",
      "ar": "جمهورية أفريقيا الوسطى",
      "es": "República Centroafricana",
      "fr": "République centrafricaine",
      "de": "Zentralafrikanische Republik",
      "pt": "República Centro-Africana",
      "ru": "Центрально-Африканская Республика",
      "zh": "中非共和国",
      "ja": "中央アフリカ共和国",
      "ko": "중앙 아프리카 공화국"
    }
  },
  {
    "code": "TD",
    "en": "Chad",
    "names": {
      "en": "Chad",
      "ar": "تشاد",
      "es": "Chad",
      "fr": "Tchad",
      "de": "Tschad",
      "pt": "Chade",
      "ru": "Чад",
      "zh": "乍得",
      "ja": "チャド",
      "ko": "차드"
    }
  },
  {
    "code": "CL",
    "en": "Chile",
    "names": {
      "en": "Chile",
      "ar": "تشيلي",
      "es": "Chile",
      "fr": "Chili",
      "de": "Chile",
      "pt": "Chile",
      "ru": "Чили",
      "zh": "智利",
      "ja": "チリ",
      "ko": "칠레"
    }
  },
  {
    "code": "CN",
    "en": "China",
    "names": {
      "en": "China",
      "ar": "الصين",
      "es": "China",
      "fr": "Chine",
      "de": "China",
      "pt": "China",
      "ru": "Китай",
      "zh": "中国",
      "ja": "中国",
      "ko": "중국"
    }
  },
  {
    "code": "CO",
    "en": "Colombia",
    "names": {
      "en": "Colombia",
      "ar": "كولومبيا",
      "es": "Colombia",
      "fr": "Colombie",
      "de": "Kolumbien",
      "pt": "Colômbia",
      "ru": "Колумбия",
      "zh": "哥伦比亚",
      "ja": "コロンビア",
      "ko": "콜롬비아"
    }
  },
  {
    "code": "KM",
    "en": "Comoros",
    "names": {
      "en": "Comoros",
      "ar": "جزر القمر",
      "es": "Comoras",
      "fr": "Comores",
      "de": "Komoren",
      "pt": "Comores",
      "ru": "Коморы",
      "zh": "科摩罗",
      "ja": "コモロ",
      "ko": "코모로"
    }
  },
  {
    "code": "CG",
    "en": "Congo",
    "names": {
      "en": "Congo",
      "ar": "الكونغو - برازافيل",
      "es": "Congo",
      "fr": "Congo-Brazzaville",
      "de": "Kongo-Brazzaville",
      "pt": "República do Congo",
      "ru": "Конго - Браззавиль",
      "zh": "刚果（布）",
      "ja": "コンゴ共和国(ブラザビル)",
      "ko": "콩고-브라자빌"
    }
  },
  {
    "code": "CD",
    "en": "Democratic Republic of the Congo",
    "names": {
      "en": "Democratic Republic of the Congo",
      "ar": "الكونغو - كينشاسا",
      "es": "República Democrática del Congo",
      "fr": "Congo-Kinshasa",
      "de": "Kongo-Kinshasa",
      "pt": "Congo - Kinshasa",
      "ru": "Конго - Киншаса",
      "zh": "刚果（金）",
      "ja": "コンゴ民主共和国(キンシャサ)",
      "ko": "콩고-킨샤사"
    }
  },
  {
    "code": "CR",
    "en": "Costa Rica",
    "names": {
      "en": "Costa Rica",
      "ar": "كوستاريكا",
      "es": "Costa Rica",
      "fr": "Costa Rica",
      "de": "Costa Rica",
      "pt": "Costa Rica",
      "ru": "Коста-Рика",
      "zh": "哥斯达黎加",
      "ja": "コスタリカ",
      "ko": "코스타리카"
    }
  },
  {
    "code": "CI",
    "en": "Côte d'Ivoire",
    "names": {
      "en": "Côte d'Ivoire",
      "ar": "ساحل العاج",
      "es": "Côte d’Ivoire",
      "fr": "Côte d’Ivoire",
      "de": "Côte d’Ivoire",
      "pt": "Costa do Marfim",
      "ru": "Кот-д’Ивуар",
      "zh": "科特迪瓦",
      "ja": "コートジボワール",
      "ko": "코트디부아르"
    }
  },
  {
    "code": "HR",
    "en": "Croatia",
    "names": {
      "en": "Croatia",
      "ar": "كرواتيا",
      "es": "Croacia",
      "fr": "Croatie",
      "de": "Kroatien",
      "pt": "Croácia",
      "ru": "Хорватия",
      "zh": "克罗地亚",
      "ja": "クロアチア",
      "ko": "크로아티아"
    }
  },
  {
    "code": "CU",
    "en": "Cuba",
    "names": {
      "en": "Cuba",
      "ar": "كوبا",
      "es": "Cuba",
      "fr": "Cuba",
      "de": "Kuba",
      "pt": "Cuba",
      "ru": "Куба",
      "zh": "古巴",
      "ja": "キューバ",
      "ko": "쿠바"
    }
  },
  {
    "code": "CY",
    "en": "Cyprus",
    "names": {
      "en": "Cyprus",
      "ar": "قبرص",
      "es": "Chipre",
      "fr": "Chypre",
      "de": "Zypern",
      "pt": "Chipre",
      "ru": "Кипр",
      "zh": "塞浦路斯",
      "ja": "キプロス",
      "ko": "키프로스"
    }
  },
  {
    "code": "CZ",
    "en": "Czechia",
    "names": {
      "en": "Czechia",
      "ar": "التشيك",
      "es": "Chequia",
      "fr": "Tchéquie",
      "de": "Tschechien",
      "pt": "Tchéquia",
      "ru": "Чехия",
      "zh": "捷克",
      "ja": "チェコ",
      "ko": "체코"
    }
  },
  {
    "code": "DK",
    "en": "Denmark",
    "names": {
      "en": "Denmark",
      "ar": "الدانمرك",
      "es": "Dinamarca",
      "fr": "Danemark",
      "de": "Dänemark",
      "pt": "Dinamarca",
      "ru": "Дания",
      "zh": "丹麦",
      "ja": "デンマーク",
      "ko": "덴마크"
    }
  },
  {
    "code": "DJ",
    "en": "Djibouti",
    "names": {
      "en": "Djibouti",
      "ar": "جيبوتي",
      "es": "Yibuti",
      "fr": "Djibouti",
      "de": "Dschibuti",
      "pt": "Djibuti",
      "ru": "Джибути",
      "zh": "吉布提",
      "ja": "ジブチ",
      "ko": "지부티"
    }
  },
  {
    "code": "DM",
    "en": "Dominica",
    "names": {
      "en": "Dominica",
      "ar": "دومينيكا",
      "es": "Dominica",
      "fr": "Dominique",
      "de": "Dominica",
      "pt": "Dominica",
      "ru": "Доминика",
      "zh": "多米尼克",
      "ja": "ドミニカ国",
      "ko": "도미니카"
    }
  },
  {
    "code": "DO",
    "en": "Dominican Republic",
    "names": {
      "en": "Dominican Republic",
      "ar": "جمهورية الدومينيكان",
      "es": "República Dominicana",
      "fr": "République dominicaine",
      "de": "Dominikanische Republik",
      "pt": "República Dominicana",
      "ru": "Доминиканская Республика",
      "zh": "多米尼加共和国",
      "ja": "ドミニカ共和国",
      "ko": "도미니카 공화국"
    }
  },
  {
    "code": "EC",
    "en": "Ecuador",
    "names": {
      "en": "Ecuador",
      "ar": "الإكوادور",
      "es": "Ecuador",
      "fr": "Équateur",
      "de": "Ecuador",
      "pt": "Equador",
      "ru": "Эквадор",
      "zh": "厄瓜多尔",
      "ja": "エクアドル",
      "ko": "에콰도르"
    }
  },
  {
    "code": "EG",
    "en": "Egypt",
    "names": {
      "en": "Egypt",
      "ar": "مصر",
      "es": "Egipto",
      "fr": "Égypte",
      "de": "Ägypten",
      "pt": "Egito",
      "ru": "Египет",
      "zh": "埃及",
      "ja": "エジプト",
      "ko": "이집트"
    }
  },
  {
    "code": "SV",
    "en": "El Salvador",
    "names": {
      "en": "El Salvador",
      "ar": "السلفادور",
      "es": "El Salvador",
      "fr": "Salvador",
      "de": "El Salvador",
      "pt": "El Salvador",
      "ru": "Сальвадор",
      "zh": "萨尔瓦多",
      "ja": "エルサルバドル",
      "ko": "엘살바도르"
    }
  },
  {
    "code": "GQ",
    "en": "Equatorial Guinea",
    "names": {
      "en": "Equatorial Guinea",
      "ar": "غينيا الاستوائية",
      "es": "Guinea Ecuatorial",
      "fr": "Guinée équatoriale",
      "de": "Äquatorialguinea",
      "pt": "Guiné Equatorial",
      "ru": "Экваториальная Гвинея",
      "zh": "赤道几内亚",
      "ja": "赤道ギニア",
      "ko": "적도 기니"
    }
  },
  {
    "code": "ER",
    "en": "Eritrea",
    "names": {
      "en": "Eritrea",
      "ar": "إريتريا",
      "es": "Eritrea",
      "fr": "Érythrée",
      "de": "Eritrea",
      "pt": "Eritreia",
      "ru": "Эритрея",
      "zh": "厄立特里亚",
      "ja": "エリトリア",
      "ko": "에리트리아"
    }
  },
  {
    "code": "EE",
    "en": "Estonia",
    "names": {
      "en": "Estonia",
      "ar": "إستونيا",
      "es": "Estonia",
      "fr": "Estonie",
      "de": "Estland",
      "pt": "Estônia",
      "ru": "Эстония",
      "zh": "爱沙尼亚",
      "ja": "エストニア",
      "ko": "에스토니아"
    }
  },
  {
    "code": "SZ",
    "en": "Eswatini",
    "names": {
      "en": "Eswatini",
      "ar": "إسواتيني",
      "es": "Esuatini",
      "fr": "Eswatini",
      "de": "Eswatini",
      "pt": "Essuatíni",
      "ru": "Эсватини",
      "zh": "斯威士兰",
      "ja": "エスワティニ",
      "ko": "에스와티니"
    }
  },
  {
    "code": "ET",
    "en": "Ethiopia",
    "names": {
      "en": "Ethiopia",
      "ar": "إثيوبيا",
      "es": "Etiopía",
      "fr": "Éthiopie",
      "de": "Äthiopien",
      "pt": "Etiópia",
      "ru": "Эфиопия",
      "zh": "埃塞俄比亚",
      "ja": "エチオピア",
      "ko": "에티오피아"
    }
  },
  {
    "code": "FJ",
    "en": "Fiji",
    "names": {
      "en": "Fiji",
      "ar": "فيجي",
      "es": "Fiyi",
      "fr": "Fidji",
      "de": "Fidschi",
      "pt": "Fiji",
      "ru": "Фиджи",
      "zh": "斐济",
      "ja": "フィジー",
      "ko": "피지"
    }
  },
  {
    "code": "FI",
    "en": "Finland",
    "names": {
      "en": "Finland",
      "ar": "فنلندا",
      "es": "Finlandia",
      "fr": "Finlande",
      "de": "Finnland",
      "pt": "Finlândia",
      "ru": "Финляндия",
      "zh": "芬兰",
      "ja": "フィンランド",
      "ko": "핀란드"
    }
  },
  {
    "code": "FR",
    "en": "France",
    "names": {
      "en": "France",
      "ar": "فرنسا",
      "es": "Francia",
      "fr": "France",
      "de": "Frankreich",
      "pt": "França",
      "ru": "Франция",
      "zh": "法国",
      "ja": "フランス",
      "ko": "프랑스"
    }
  },
  {
    "code": "GA",
    "en": "Gabon",
    "names": {
      "en": "Gabon",
      "ar": "الغابون",
      "es": "Gabón",
      "fr": "Gabon",
      "de": "Gabun",
      "pt": "Gabão",
      "ru": "Габон",
      "zh": "加蓬",
      "ja": "ガボン",
      "ko": "가봉"
    }
  },
  {
    "code": "GM",
    "en": "Gambia",
    "names": {
      "en": "Gambia",
      "ar": "غامبيا",
      "es": "Gambia",
      "fr": "Gambie",
      "de": "Gambia",
      "pt": "Gâmbia",
      "ru": "Гамбия",
      "zh": "冈比亚",
      "ja": "ガンビア",
      "ko": "감비아"
    }
  },
  {
    "code": "GE",
    "en": "Georgia",
    "names": {
      "en": "Georgia",
      "ar": "جورجيا",
      "es": "Georgia",
      "fr": "Géorgie",
      "de": "Georgien",
      "pt": "Geórgia",
      "ru": "Грузия",
      "zh": "格鲁吉亚",
      "ja": "ジョージア",
      "ko": "조지아"
    }
  },
  {
    "code": "DE",
    "en": "Germany",
    "names": {
      "en": "Germany",
      "ar": "ألمانيا",
      "es": "Alemania",
      "fr": "Allemagne",
      "de": "Deutschland",
      "pt": "Alemanha",
      "ru": "Германия",
      "zh": "德国",
      "ja": "ドイツ",
      "ko": "독일"
    }
  },
  {
    "code": "GH",
    "en": "Ghana",
    "names": {
      "en": "Ghana",
      "ar": "غانا",
      "es": "Ghana",
      "fr": "Ghana",
      "de": "Ghana",
      "pt": "Gana",
      "ru": "Гана",
      "zh": "加纳",
      "ja": "ガーナ",
      "ko": "가나"
    }
  },
  {
    "code": "GR",
    "en": "Greece",
    "names": {
      "en": "Greece",
      "ar": "اليونان",
      "es": "Grecia",
      "fr": "Grèce",
      "de": "Griechenland",
      "pt": "Grécia",
      "ru": "Греция",
      "zh": "希腊",
      "ja": "ギリシャ",
      "ko": "그리스"
    }
  },
  {
    "code": "GD",
    "en": "Grenada",
    "names": {
      "en": "Grenada",
      "ar": "غرينادا",
      "es": "Granada",
      "fr": "Grenade",
      "de": "Grenada",
      "pt": "Granada",
      "ru": "Гренада",
      "zh": "格林纳达",
      "ja": "グレナダ",
      "ko": "그레나다"
    }
  },
  {
    "code": "GT",
    "en": "Guatemala",
    "names": {
      "en": "Guatemala",
      "ar": "غواتيمالا",
      "es": "Guatemala",
      "fr": "Guatemala",
      "de": "Guatemala",
      "pt": "Guatemala",
      "ru": "Гватемала",
      "zh": "危地马拉",
      "ja": "グアテマラ",
      "ko": "과테말라"
    }
  },
  {
    "code": "GN",
    "en": "Guinea",
    "names": {
      "en": "Guinea",
      "ar": "غينيا",
      "es": "Guinea",
      "fr": "Guinée",
      "de": "Guinea",
      "pt": "Guiné",
      "ru": "Гвинея",
      "zh": "几内亚",
      "ja": "ギニア",
      "ko": "기니"
    }
  },
  {
    "code": "GW",
    "en": "Guinea-Bissau",
    "names": {
      "en": "Guinea-Bissau",
      "ar": "غينيا بيساو",
      "es": "Guinea-Bisáu",
      "fr": "Guinée-Bissau",
      "de": "Guinea-Bissau",
      "pt": "Guiné-Bissau",
      "ru": "Гвинея-Бисау",
      "zh": "几内亚比绍",
      "ja": "ギニアビサウ",
      "ko": "기니비사우"
    }
  },
  {
    "code": "GY",
    "en": "Guyana",
    "names": {
      "en": "Guyana",
      "ar": "غيانا",
      "es": "Guyana",
      "fr": "Guyana",
      "de": "Guyana",
      "pt": "Guiana",
      "ru": "Гайана",
      "zh": "圭亚那",
      "ja": "ガイアナ",
      "ko": "가이아나"
    }
  },
  {
    "code": "HT",
    "en": "Haiti",
    "names": {
      "en": "Haiti",
      "ar": "هايتي",
      "es": "Haití",
      "fr": "Haïti",
      "de": "Haiti",
      "pt": "Haiti",
      "ru": "Гаити",
      "zh": "海地",
      "ja": "ハイチ",
      "ko": "아이티"
    }
  },
  {
    "code": "HN",
    "en": "Honduras",
    "names": {
      "en": "Honduras",
      "ar": "هندوراس",
      "es": "Honduras",
      "fr": "Honduras",
      "de": "Honduras",
      "pt": "Honduras",
      "ru": "Гондурас",
      "zh": "洪都拉斯",
      "ja": "ホンジュラス",
      "ko": "온두라스"
    }
  },
  {
    "code": "HU",
    "en": "Hungary",
    "names": {
      "en": "Hungary",
      "ar": "هنغاريا",
      "es": "Hungría",
      "fr": "Hongrie",
      "de": "Ungarn",
      "pt": "Hungria",
      "ru": "Венгрия",
      "zh": "匈牙利",
      "ja": "ハンガリー",
      "ko": "헝가리"
    }
  },
  {
    "code": "IS",
    "en": "Iceland",
    "names": {
      "en": "Iceland",
      "ar": "آيسلندا",
      "es": "Islandia",
      "fr": "Islande",
      "de": "Island",
      "pt": "Islândia",
      "ru": "Исландия",
      "zh": "冰岛",
      "ja": "アイスランド",
      "ko": "아이슬란드"
    }
  },
  {
    "code": "IN",
    "en": "India",
    "names": {
      "en": "India",
      "ar": "الهند",
      "es": "India",
      "fr": "Inde",
      "de": "Indien",
      "pt": "Índia",
      "ru": "Индия",
      "zh": "印度",
      "ja": "インド",
      "ko": "인도"
    }
  },
  {
    "code": "ID",
    "en": "Indonesia",
    "names": {
      "en": "Indonesia",
      "ar": "إندونيسيا",
      "es": "Indonesia",
      "fr": "Indonésie",
      "de": "Indonesien",
      "pt": "Indonésia",
      "ru": "Индонезия",
      "zh": "印度尼西亚",
      "ja": "インドネシア",
      "ko": "인도네시아"
    }
  },
  {
    "code": "IR",
    "en": "Iran",
    "names": {
      "en": "Iran",
      "ar": "إيران",
      "es": "Irán",
      "fr": "Iran",
      "de": "Iran",
      "pt": "Irã",
      "ru": "Иран",
      "zh": "伊朗",
      "ja": "イラン",
      "ko": "이란"
    }
  },
  {
    "code": "IQ",
    "en": "Iraq",
    "names": {
      "en": "Iraq",
      "ar": "العراق",
      "es": "Irak",
      "fr": "Irak",
      "de": "Irak",
      "pt": "Iraque",
      "ru": "Ирак",
      "zh": "伊拉克",
      "ja": "イラク",
      "ko": "이라크"
    }
  },
  {
    "code": "IE",
    "en": "Ireland",
    "names": {
      "en": "Ireland",
      "ar": "أيرلندا",
      "es": "Irlanda",
      "fr": "Irlande",
      "de": "Irland",
      "pt": "Irlanda",
      "ru": "Ирландия",
      "zh": "爱尔兰",
      "ja": "アイルランド",
      "ko": "아일랜드"
    }
  },
  {
    "code": "IL",
    "en": "Israel",
    "names": {
      "en": "Israel",
      "ar": "إسرائيل",
      "es": "Israel",
      "fr": "Israël",
      "de": "Israel",
      "pt": "Israel",
      "ru": "Израиль",
      "zh": "以色列",
      "ja": "イスラエル",
      "ko": "이스라엘"
    }
  },
  {
    "code": "IT",
    "en": "Italy",
    "names": {
      "en": "Italy",
      "ar": "إيطاليا",
      "es": "Italia",
      "fr": "Italie",
      "de": "Italien",
      "pt": "Itália",
      "ru": "Италия",
      "zh": "意大利",
      "ja": "イタリア",
      "ko": "이탈리아"
    }
  },
  {
    "code": "JM",
    "en": "Jamaica",
    "names": {
      "en": "Jamaica",
      "ar": "جامايكا",
      "es": "Jamaica",
      "fr": "Jamaïque",
      "de": "Jamaika",
      "pt": "Jamaica",
      "ru": "Ямайка",
      "zh": "牙买加",
      "ja": "ジャマイカ",
      "ko": "자메이카"
    }
  },
  {
    "code": "JP",
    "en": "Japan",
    "names": {
      "en": "Japan",
      "ar": "اليابان",
      "es": "Japón",
      "fr": "Japon",
      "de": "Japan",
      "pt": "Japão",
      "ru": "Япония",
      "zh": "日本",
      "ja": "日本",
      "ko": "일본"
    }
  },
  {
    "code": "JO",
    "en": "Jordan",
    "names": {
      "en": "Jordan",
      "ar": "الأردن",
      "es": "Jordania",
      "fr": "Jordanie",
      "de": "Jordanien",
      "pt": "Jordânia",
      "ru": "Иордания",
      "zh": "约旦",
      "ja": "ヨルダン",
      "ko": "요르단"
    }
  },
  {
    "code": "KZ",
    "en": "Kazakhstan",
    "names": {
      "en": "Kazakhstan",
      "ar": "كازاخستان",
      "es": "Kazajistán",
      "fr": "Kazakhstan",
      "de": "Kasachstan",
      "pt": "Cazaquistão",
      "ru": "Казахстан",
      "zh": "哈萨克斯坦",
      "ja": "カザフスタン",
      "ko": "카자흐스탄"
    }
  },
  {
    "code": "KE",
    "en": "Kenya",
    "names": {
      "en": "Kenya",
      "ar": "كينيا",
      "es": "Kenia",
      "fr": "Kenya",
      "de": "Kenia",
      "pt": "Quênia",
      "ru": "Кения",
      "zh": "肯尼亚",
      "ja": "ケニア",
      "ko": "케냐"
    }
  },
  {
    "code": "KI",
    "en": "Kiribati",
    "names": {
      "en": "Kiribati",
      "ar": "كيريباتي",
      "es": "Kiribati",
      "fr": "Kiribati",
      "de": "Kiribati",
      "pt": "Quiribati",
      "ru": "Кирибати",
      "zh": "基里巴斯",
      "ja": "キリバス",
      "ko": "키리바시"
    }
  },
  {
    "code": "XK",
    "en": "Kosovo",
    "names": {
      "en": "Kosovo",
      "ar": "كوسوفو",
      "es": "Kosovo",
      "fr": "Kosovo",
      "de": "Kosovo",
      "pt": "Kosovo",
      "ru": "Косово",
      "zh": "科索沃",
      "ja": "コソボ",
      "ko": "코소보"
    }
  },
  {
    "code": "KW",
    "en": "Kuwait",
    "names": {
      "en": "Kuwait",
      "ar": "الكويت",
      "es": "Kuwait",
      "fr": "Koweït",
      "de": "Kuwait",
      "pt": "Kuwait",
      "ru": "Кувейт",
      "zh": "科威特",
      "ja": "クウェート",
      "ko": "쿠웨이트"
    }
  },
  {
    "code": "KG",
    "en": "Kyrgyzstan",
    "names": {
      "en": "Kyrgyzstan",
      "ar": "قيرغيزستان",
      "es": "Kirguistán",
      "fr": "Kirghizstan",
      "de": "Kirgisistan",
      "pt": "Quirguistão",
      "ru": "Киргизия",
      "zh": "吉尔吉斯斯坦",
      "ja": "キルギス",
      "ko": "키르기스스탄"
    }
  },
  {
    "code": "LA",
    "en": "Laos",
    "names": {
      "en": "Laos",
      "ar": "لاوس",
      "es": "Laos",
      "fr": "Laos",
      "de": "Laos",
      "pt": "Laos",
      "ru": "Лаос",
      "zh": "老挝",
      "ja": "ラオス",
      "ko": "라오스"
    }
  },
  {
    "code": "LV",
    "en": "Latvia",
    "names": {
      "en": "Latvia",
      "ar": "لاتفيا",
      "es": "Letonia",
      "fr": "Lettonie",
      "de": "Lettland",
      "pt": "Letônia",
      "ru": "Латвия",
      "zh": "拉脱维亚",
      "ja": "ラトビア",
      "ko": "라트비아"
    }
  },
  {
    "code": "LB",
    "en": "Lebanon",
    "names": {
      "en": "Lebanon",
      "ar": "لبنان",
      "es": "Líbano",
      "fr": "Liban",
      "de": "Libanon",
      "pt": "Líbano",
      "ru": "Ливан",
      "zh": "黎巴嫩",
      "ja": "レバノン",
      "ko": "레바논"
    }
  },
  {
    "code": "LS",
    "en": "Lesotho",
    "names": {
      "en": "Lesotho",
      "ar": "ليسوتو",
      "es": "Lesoto",
      "fr": "Lesotho",
      "de": "Lesotho",
      "pt": "Lesoto",
      "ru": "Лесото",
      "zh": "莱索托",
      "ja": "レソト",
      "ko": "레소토"
    }
  },
  {
    "code": "LR",
    "en": "Liberia",
    "names": {
      "en": "Liberia",
      "ar": "ليبيريا",
      "es": "Liberia",
      "fr": "Liberia",
      "de": "Liberia",
      "pt": "Libéria",
      "ru": "Либерия",
      "zh": "利比里亚",
      "ja": "リベリア",
      "ko": "라이베리아"
    }
  },
  {
    "code": "LY",
    "en": "Libya",
    "names": {
      "en": "Libya",
      "ar": "ليبيا",
      "es": "Libia",
      "fr": "Libye",
      "de": "Libyen",
      "pt": "Líbia",
      "ru": "Ливия",
      "zh": "利比亚",
      "ja": "リビア",
      "ko": "리비아"
    }
  },
  {
    "code": "LI",
    "en": "Liechtenstein",
    "names": {
      "en": "Liechtenstein",
      "ar": "ليختنشتاين",
      "es": "Liechtenstein",
      "fr": "Liechtenstein",
      "de": "Liechtenstein",
      "pt": "Liechtenstein",
      "ru": "Лихтенштейн",
      "zh": "列支敦士登",
      "ja": "リヒテンシュタイン",
      "ko": "리히텐슈타인"
    }
  },
  {
    "code": "LT",
    "en": "Lithuania",
    "names": {
      "en": "Lithuania",
      "ar": "ليتوانيا",
      "es": "Lituania",
      "fr": "Lituanie",
      "de": "Litauen",
      "pt": "Lituânia",
      "ru": "Литва",
      "zh": "立陶宛",
      "ja": "リトアニア",
      "ko": "리투아니아"
    }
  },
  {
    "code": "LU",
    "en": "Luxembourg",
    "names": {
      "en": "Luxembourg",
      "ar": "لوكسمبورغ",
      "es": "Luxemburgo",
      "fr": "Luxembourg",
      "de": "Luxemburg",
      "pt": "Luxemburgo",
      "ru": "Люксембург",
      "zh": "卢森堡",
      "ja": "ルクセンブルク",
      "ko": "룩셈부르크"
    }
  },
  {
    "code": "MG",
    "en": "Madagascar",
    "names": {
      "en": "Madagascar",
      "ar": "مدغشقر",
      "es": "Madagascar",
      "fr": "Madagascar",
      "de": "Madagaskar",
      "pt": "Madagascar",
      "ru": "Мадагаскар",
      "zh": "马达加斯加",
      "ja": "マダガスカル",
      "ko": "마다가스카르"
    }
  },
  {
    "code": "MW",
    "en": "Malawi",
    "names": {
      "en": "Malawi",
      "ar": "ملاوي",
      "es": "Malaui",
      "fr": "Malawi",
      "de": "Malawi",
      "pt": "Malaui",
      "ru": "Малави",
      "zh": "马拉维",
      "ja": "マラウイ",
      "ko": "말라위"
    }
  },
  {
    "code": "MY",
    "en": "Malaysia",
    "names": {
      "en": "Malaysia",
      "ar": "ماليزيا",
      "es": "Malasia",
      "fr": "Malaisie",
      "de": "Malaysia",
      "pt": "Malásia",
      "ru": "Малайзия",
      "zh": "马来西亚",
      "ja": "マレーシア",
      "ko": "말레이시아"
    }
  },
  {
    "code": "MV",
    "en": "Maldives",
    "names": {
      "en": "Maldives",
      "ar": "جزر المالديف",
      "es": "Maldivas",
      "fr": "Maldives",
      "de": "Malediven",
      "pt": "Maldivas",
      "ru": "Мальдивы",
      "zh": "马尔代夫",
      "ja": "モルディブ",
      "ko": "몰디브"
    }
  },
  {
    "code": "ML",
    "en": "Mali",
    "names": {
      "en": "Mali",
      "ar": "مالي",
      "es": "Mali",
      "fr": "Mali",
      "de": "Mali",
      "pt": "Mali",
      "ru": "Мали",
      "zh": "马里",
      "ja": "マリ",
      "ko": "말리"
    }
  },
  {
    "code": "MT",
    "en": "Malta",
    "names": {
      "en": "Malta",
      "ar": "مالطا",
      "es": "Malta",
      "fr": "Malte",
      "de": "Malta",
      "pt": "Malta",
      "ru": "Мальта",
      "zh": "马耳他",
      "ja": "マルタ",
      "ko": "몰타"
    }
  },
  {
    "code": "MH",
    "en": "Marshall Islands",
    "names": {
      "en": "Marshall Islands",
      "ar": "جزر مارشال",
      "es": "Islas Marshall",
      "fr": "Îles Marshall",
      "de": "Marshallinseln",
      "pt": "Ilhas Marshall",
      "ru": "Маршалловы о-ва",
      "zh": "马绍尔群岛",
      "ja": "マーシャル諸島",
      "ko": "마셜 제도"
    }
  },
  {
    "code": "MR",
    "en": "Mauritania",
    "names": {
      "en": "Mauritania",
      "ar": "موريتانيا",
      "es": "Mauritania",
      "fr": "Mauritanie",
      "de": "Mauretanien",
      "pt": "Mauritânia",
      "ru": "Мавритания",
      "zh": "毛里塔尼亚",
      "ja": "モーリタニア",
      "ko": "모리타니"
    }
  },
  {
    "code": "MU",
    "en": "Mauritius",
    "names": {
      "en": "Mauritius",
      "ar": "موريشيوس",
      "es": "Mauricio",
      "fr": "Maurice",
      "de": "Mauritius",
      "pt": "Maurício",
      "ru": "Маврикий",
      "zh": "毛里求斯",
      "ja": "モーリシャス",
      "ko": "모리셔스"
    }
  },
  {
    "code": "MX",
    "en": "Mexico",
    "names": {
      "en": "Mexico",
      "ar": "المكسيك",
      "es": "México",
      "fr": "Mexique",
      "de": "Mexiko",
      "pt": "México",
      "ru": "Мексика",
      "zh": "墨西哥",
      "ja": "メキシコ",
      "ko": "멕시코"
    }
  },
  {
    "code": "FM",
    "en": "Micronesia",
    "names": {
      "en": "Micronesia",
      "ar": "ميكرونيزيا",
      "es": "Micronesia",
      "fr": "Micronésie",
      "de": "Mikronesien",
      "pt": "Micronésia",
      "ru": "Федеративные Штаты Микронезии",
      "zh": "密克罗尼西亚",
      "ja": "ミクロネシア連邦",
      "ko": "미크로네시아"
    }
  },
  {
    "code": "MD",
    "en": "Moldova",
    "names": {
      "en": "Moldova",
      "ar": "مولدوفا",
      "es": "Moldavia",
      "fr": "Moldavie",
      "de": "Republik Moldau",
      "pt": "Moldávia",
      "ru": "Молдова",
      "zh": "摩尔多瓦",
      "ja": "モルドバ",
      "ko": "몰도바"
    }
  },
  {
    "code": "MC",
    "en": "Monaco",
    "names": {
      "en": "Monaco",
      "ar": "موناكو",
      "es": "Mónaco",
      "fr": "Monaco",
      "de": "Monaco",
      "pt": "Mônaco",
      "ru": "Монако",
      "zh": "摩纳哥",
      "ja": "モナコ",
      "ko": "모나코"
    }
  },
  {
    "code": "MN",
    "en": "Mongolia",
    "names": {
      "en": "Mongolia",
      "ar": "منغوليا",
      "es": "Mongolia",
      "fr": "Mongolie",
      "de": "Mongolei",
      "pt": "Mongólia",
      "ru": "Монголия",
      "zh": "蒙古",
      "ja": "モンゴル",
      "ko": "몽골"
    }
  },
  {
    "code": "ME",
    "en": "Montenegro",
    "names": {
      "en": "Montenegro",
      "ar": "الجبل الأسود",
      "es": "Montenegro",
      "fr": "Monténégro",
      "de": "Montenegro",
      "pt": "Montenegro",
      "ru": "Черногория",
      "zh": "黑山",
      "ja": "モンテネグロ",
      "ko": "몬테네그로"
    }
  },
  {
    "code": "MA",
    "en": "Morocco",
    "names": {
      "en": "Morocco",
      "ar": "المغرب",
      "es": "Marruecos",
      "fr": "Maroc",
      "de": "Marokko",
      "pt": "Marrocos",
      "ru": "Марокко",
      "zh": "摩洛哥",
      "ja": "モロッコ",
      "ko": "모로코"
    }
  },
  {
    "code": "MZ",
    "en": "Mozambique",
    "names": {
      "en": "Mozambique",
      "ar": "موزمبيق",
      "es": "Mozambique",
      "fr": "Mozambique",
      "de": "Mosambik",
      "pt": "Moçambique",
      "ru": "Мозамбик",
      "zh": "莫桑比克",
      "ja": "モザンビーク",
      "ko": "모잠비크"
    }
  },
  {
    "code": "MM",
    "en": "Myanmar",
    "names": {
      "en": "Myanmar",
      "ar": "ميانمار (بورما)",
      "es": "Myanmar (Birmania)",
      "fr": "Myanmar (Birmanie)",
      "de": "Myanmar",
      "pt": "Mianmar (Birmânia)",
      "ru": "Мьянма (Бирма)",
      "zh": "缅甸",
      "ja": "ミャンマー (ビルマ)",
      "ko": "미얀마"
    }
  },
  {
    "code": "NA",
    "en": "Namibia",
    "names": {
      "en": "Namibia",
      "ar": "ناميبيا",
      "es": "Namibia",
      "fr": "Namibie",
      "de": "Namibia",
      "pt": "Namíbia",
      "ru": "Намибия",
      "zh": "纳米比亚",
      "ja": "ナミビア",
      "ko": "나미비아"
    }
  },
  {
    "code": "NR",
    "en": "Nauru",
    "names": {
      "en": "Nauru",
      "ar": "ناورو",
      "es": "Nauru",
      "fr": "Nauru",
      "de": "Nauru",
      "pt": "Nauru",
      "ru": "Науру",
      "zh": "瑙鲁",
      "ja": "ナウル",
      "ko": "나우루"
    }
  },
  {
    "code": "NP",
    "en": "Nepal",
    "names": {
      "en": "Nepal",
      "ar": "نيبال",
      "es": "Nepal",
      "fr": "Népal",
      "de": "Nepal",
      "pt": "Nepal",
      "ru": "Непал",
      "zh": "尼泊尔",
      "ja": "ネパール",
      "ko": "네팔"
    }
  },
  {
    "code": "NL",
    "en": "Netherlands",
    "names": {
      "en": "Netherlands",
      "ar": "هولندا",
      "es": "Países Bajos",
      "fr": "Pays-Bas",
      "de": "Niederlande",
      "pt": "Países Baixos",
      "ru": "Нидерланды",
      "zh": "荷兰",
      "ja": "オランダ",
      "ko": "네덜란드"
    }
  },
  {
    "code": "NZ",
    "en": "New Zealand",
    "names": {
      "en": "New Zealand",
      "ar": "نيوزيلندا",
      "es": "Nueva Zelanda",
      "fr": "Nouvelle-Zélande",
      "de": "Neuseeland",
      "pt": "Nova Zelândia",
      "ru": "Новая Зеландия",
      "zh": "新西兰",
      "ja": "ニュージーランド",
      "ko": "뉴질랜드"
    }
  },
  {
    "code": "NI",
    "en": "Nicaragua",
    "names": {
      "en": "Nicaragua",
      "ar": "نيكاراغوا",
      "es": "Nicaragua",
      "fr": "Nicaragua",
      "de": "Nicaragua",
      "pt": "Nicarágua",
      "ru": "Никарагуа",
      "zh": "尼加拉瓜",
      "ja": "ニカラグア",
      "ko": "니카라과"
    }
  },
  {
    "code": "NE",
    "en": "Niger",
    "names": {
      "en": "Niger",
      "ar": "النيجر",
      "es": "Níger",
      "fr": "Niger",
      "de": "Niger",
      "pt": "Níger",
      "ru": "Нигер",
      "zh": "尼日尔",
      "ja": "ニジェール",
      "ko": "니제르"
    }
  },
  {
    "code": "NG",
    "en": "Nigeria",
    "names": {
      "en": "Nigeria",
      "ar": "نيجيريا",
      "es": "Nigeria",
      "fr": "Nigeria",
      "de": "Nigeria",
      "pt": "Nigéria",
      "ru": "Нигерия",
      "zh": "尼日利亚",
      "ja": "ナイジェリア",
      "ko": "나이지리아"
    }
  },
  {
    "code": "KP",
    "en": "North Korea",
    "names": {
      "en": "North Korea",
      "ar": "كوريا الشمالية",
      "es": "Corea del Norte",
      "fr": "Corée du Nord",
      "de": "Nordkorea",
      "pt": "Coreia do Norte",
      "ru": "КНДР",
      "zh": "朝鲜",
      "ja": "北朝鮮",
      "ko": "북한"
    }
  },
  {
    "code": "MK",
    "en": "North Macedonia",
    "names": {
      "en": "North Macedonia",
      "ar": "مقدونيا الشمالية",
      "es": "Macedonia del Norte",
      "fr": "Macédoine du Nord",
      "de": "Nordmazedonien",
      "pt": "Macedônia do Norte",
      "ru": "Северная Македония",
      "zh": "北马其顿",
      "ja": "北マケドニア",
      "ko": "북마케도니아"
    }
  },
  {
    "code": "NO",
    "en": "Norway",
    "names": {
      "en": "Norway",
      "ar": "النرويج",
      "es": "Noruega",
      "fr": "Norvège",
      "de": "Norwegen",
      "pt": "Noruega",
      "ru": "Норвегия",
      "zh": "挪威",
      "ja": "ノルウェー",
      "ko": "노르웨이"
    }
  },
  {
    "code": "OM",
    "en": "Oman",
    "names": {
      "en": "Oman",
      "ar": "عُمان",
      "es": "Omán",
      "fr": "Oman",
      "de": "Oman",
      "pt": "Omã",
      "ru": "Оман",
      "zh": "阿曼",
      "ja": "オマーン",
      "ko": "오만"
    }
  },
  {
    "code": "PK",
    "en": "Pakistan",
    "names": {
      "en": "Pakistan",
      "ar": "باكستان",
      "es": "Pakistán",
      "fr": "Pakistan",
      "de": "Pakistan",
      "pt": "Paquistão",
      "ru": "Пакистан",
      "zh": "巴基斯坦",
      "ja": "パキスタン",
      "ko": "파키스탄"
    }
  },
  {
    "code": "PW",
    "en": "Palau",
    "names": {
      "en": "Palau",
      "ar": "بالاو",
      "es": "Palaos",
      "fr": "Palaos",
      "de": "Palau",
      "pt": "Palau",
      "ru": "Палау",
      "zh": "帕劳",
      "ja": "パラオ",
      "ko": "팔라우"
    }
  },
  {
    "code": "PS",
    "en": "Palestine",
    "names": {
      "en": "Palestine",
      "ar": "فلسطين",
      "es": "Palestina",
      "fr": "Palestine",
      "de": "Palästina",
      "pt": "Palestina",
      "ru": "Палестина",
      "zh": "巴勒斯坦",
      "ja": "パレスチナ",
      "ko": "팔레스타인"
    }
  },
  {
    "code": "PA",
    "en": "Panama",
    "names": {
      "en": "Panama",
      "ar": "بنما",
      "es": "Panamá",
      "fr": "Panama",
      "de": "Panama",
      "pt": "Panamá",
      "ru": "Панама",
      "zh": "巴拿马",
      "ja": "パナマ",
      "ko": "파나마"
    }
  },
  {
    "code": "PG",
    "en": "Papua New Guinea",
    "names": {
      "en": "Papua New Guinea",
      "ar": "بابوا غينيا الجديدة",
      "es": "Papúa Nueva Guinea",
      "fr": "Papouasie-Nouvelle-Guinée",
      "de": "Papua-Neuguinea",
      "pt": "Papua-Nova Guiné",
      "ru": "Папуа — Новая Гвинея",
      "zh": "巴布亚新几内亚",
      "ja": "パプアニューギニア",
      "ko": "파푸아뉴기니"
    }
  },
  {
    "code": "PY",
    "en": "Paraguay",
    "names": {
      "en": "Paraguay",
      "ar": "باراغواي",
      "es": "Paraguay",
      "fr": "Paraguay",
      "de": "Paraguay",
      "pt": "Paraguai",
      "ru": "Парагвай",
      "zh": "巴拉圭",
      "ja": "パラグアイ",
      "ko": "파라과이"
    }
  },
  {
    "code": "PE",
    "en": "Peru",
    "names": {
      "en": "Peru",
      "ar": "بيرو",
      "es": "Perú",
      "fr": "Pérou",
      "de": "Peru",
      "pt": "Peru",
      "ru": "Перу",
      "zh": "秘鲁",
      "ja": "ペルー",
      "ko": "페루"
    }
  },
  {
    "code": "PH",
    "en": "Philippines",
    "names": {
      "en": "Philippines",
      "ar": "الفلبين",
      "es": "Filipinas",
      "fr": "Philippines",
      "de": "Philippinen",
      "pt": "Filipinas",
      "ru": "Филиппины",
      "zh": "菲律宾",
      "ja": "フィリピン",
      "ko": "필리핀"
    }
  },
  {
    "code": "PL",
    "en": "Poland",
    "names": {
      "en": "Poland",
      "ar": "بولندا",
      "es": "Polonia",
      "fr": "Pologne",
      "de": "Polen",
      "pt": "Polônia",
      "ru": "Польша",
      "zh": "波兰",
      "ja": "ポーランド",
      "ko": "폴란드"
    }
  },
  {
    "code": "PT",
    "en": "Portugal",
    "names": {
      "en": "Portugal",
      "ar": "البرتغال",
      "es": "Portugal",
      "fr": "Portugal",
      "de": "Portugal",
      "pt": "Portugal",
      "ru": "Португалия",
      "zh": "葡萄牙",
      "ja": "ポルトガル",
      "ko": "포르투갈"
    }
  },
  {
    "code": "QA",
    "en": "Qatar",
    "names": {
      "en": "Qatar",
      "ar": "قطر",
      "es": "Catar",
      "fr": "Qatar",
      "de": "Katar",
      "pt": "Catar",
      "ru": "Катар",
      "zh": "卡塔尔",
      "ja": "カタール",
      "ko": "카타르"
    }
  },
  {
    "code": "RO",
    "en": "Romania",
    "names": {
      "en": "Romania",
      "ar": "رومانيا",
      "es": "Rumanía",
      "fr": "Roumanie",
      "de": "Rumänien",
      "pt": "Romênia",
      "ru": "Румыния",
      "zh": "罗马尼亚",
      "ja": "ルーマニア",
      "ko": "루마니아"
    }
  },
  {
    "code": "RU",
    "en": "Russia",
    "names": {
      "en": "Russia",
      "ar": "روسيا",
      "es": "Rusia",
      "fr": "Russie",
      "de": "Russland",
      "pt": "Rússia",
      "ru": "Россия",
      "zh": "俄罗斯",
      "ja": "ロシア",
      "ko": "러시아"
    }
  },
  {
    "code": "RW",
    "en": "Rwanda",
    "names": {
      "en": "Rwanda",
      "ar": "رواندا",
      "es": "Ruanda",
      "fr": "Rwanda",
      "de": "Ruanda",
      "pt": "Ruanda",
      "ru": "Руанда",
      "zh": "卢旺达",
      "ja": "ルワンダ",
      "ko": "르완다"
    }
  },
  {
    "code": "KN",
    "en": "Saint Kitts and Nevis",
    "names": {
      "en": "Saint Kitts and Nevis",
      "ar": "سانت كيتس ونيفيس",
      "es": "San Cristóbal y Nieves",
      "fr": "Saint-Christophe-et-Niévès",
      "de": "St. Kitts und Nevis",
      "pt": "São Cristóvão e Névis",
      "ru": "Сент-Китс и Невис",
      "zh": "圣基茨和尼维斯",
      "ja": "セントクリストファー・ネーヴィス",
      "ko": "세인트키츠 네비스"
    }
  },
  {
    "code": "LC",
    "en": "Saint Lucia",
    "names": {
      "en": "Saint Lucia",
      "ar": "سانت لوسيا",
      "es": "Santa Lucía",
      "fr": "Sainte-Lucie",
      "de": "St. Lucia",
      "pt": "Santa Lúcia",
      "ru": "Сент-Люсия",
      "zh": "圣卢西亚",
      "ja": "セントルシア",
      "ko": "세인트루시아"
    }
  },
  {
    "code": "VC",
    "en": "Saint Vincent and the Grenadines",
    "names": {
      "en": "Saint Vincent and the Grenadines",
      "ar": "سانت فنسنت وجزر غرينادين",
      "es": "San Vicente y las Granadinas",
      "fr": "Saint-Vincent-et-les Grenadines",
      "de": "St. Vincent und die Grenadinen",
      "pt": "São Vicente e Granadinas",
      "ru": "Сент-Винсент и Гренадины",
      "zh": "圣文森特和格林纳丁斯",
      "ja": "セントビンセント及びグレナディーン諸島",
      "ko": "세인트빈센트그레나딘"
    }
  },
  {
    "code": "WS",
    "en": "Samoa",
    "names": {
      "en": "Samoa",
      "ar": "ساموا",
      "es": "Samoa",
      "fr": "Samoa",
      "de": "Samoa",
      "pt": "Samoa",
      "ru": "Самоа",
      "zh": "萨摩亚",
      "ja": "サモア",
      "ko": "사모아"
    }
  },
  {
    "code": "SM",
    "en": "San Marino",
    "names": {
      "en": "San Marino",
      "ar": "سان مارينو",
      "es": "San Marino",
      "fr": "Saint-Marin",
      "de": "San Marino",
      "pt": "San Marino",
      "ru": "Сан-Марино",
      "zh": "圣马力诺",
      "ja": "サンマリノ",
      "ko": "산마리노"
    }
  },
  {
    "code": "ST",
    "en": "Sao Tome and Principe",
    "names": {
      "en": "Sao Tome and Principe",
      "ar": "ساو تومي وبرينسيبي",
      "es": "Santo Tomé y Príncipe",
      "fr": "Sao Tomé-et-Principe",
      "de": "São Tomé und Príncipe",
      "pt": "São Tomé e Príncipe",
      "ru": "Сан-Томе и Принсипи",
      "zh": "圣多美和普林西比",
      "ja": "サントメ・プリンシペ",
      "ko": "상투메 프린시페"
    }
  },
  {
    "code": "SA",
    "en": "Saudi Arabia",
    "names": {
      "en": "Saudi Arabia",
      "ar": "المملكة العربية السعودية",
      "es": "Arabia Saudí",
      "fr": "Arabie saoudite",
      "de": "Saudi-Arabien",
      "pt": "Arábia Saudita",
      "ru": "Саудовская Аравия",
      "zh": "沙特阿拉伯",
      "ja": "サウジアラビア",
      "ko": "사우디아라비아"
    }
  },
  {
    "code": "SN",
    "en": "Senegal",
    "names": {
      "en": "Senegal",
      "ar": "السنغال",
      "es": "Senegal",
      "fr": "Sénégal",
      "de": "Senegal",
      "pt": "Senegal",
      "ru": "Сенегал",
      "zh": "塞内加尔",
      "ja": "セネガル",
      "ko": "세네갈"
    }
  },
  {
    "code": "RS",
    "en": "Serbia",
    "names": {
      "en": "Serbia",
      "ar": "صربيا",
      "es": "Serbia",
      "fr": "Serbie",
      "de": "Serbien",
      "pt": "Sérvia",
      "ru": "Сербия",
      "zh": "塞尔维亚",
      "ja": "セルビア",
      "ko": "세르비아"
    }
  },
  {
    "code": "SC",
    "en": "Seychelles",
    "names": {
      "en": "Seychelles",
      "ar": "سيشل",
      "es": "Seychelles",
      "fr": "Seychelles",
      "de": "Seychellen",
      "pt": "Seicheles",
      "ru": "Сейшельские о-ва",
      "zh": "塞舌尔",
      "ja": "セーシェル",
      "ko": "세이셸"
    }
  },
  {
    "code": "SL",
    "en": "Sierra Leone",
    "names": {
      "en": "Sierra Leone",
      "ar": "سيراليون",
      "es": "Sierra Leona",
      "fr": "Sierra Leone",
      "de": "Sierra Leone",
      "pt": "Serra Leoa",
      "ru": "Сьерра-Леоне",
      "zh": "塞拉利昂",
      "ja": "シエラレオネ",
      "ko": "시에라리온"
    }
  },
  {
    "code": "SG",
    "en": "Singapore",
    "names": {
      "en": "Singapore",
      "ar": "سنغافورة",
      "es": "Singapur",
      "fr": "Singapour",
      "de": "Singapur",
      "pt": "Singapura",
      "ru": "Сингапур",
      "zh": "新加坡",
      "ja": "シンガポール",
      "ko": "싱가포르"
    }
  },
  {
    "code": "SK",
    "en": "Slovakia",
    "names": {
      "en": "Slovakia",
      "ar": "سلوفاكيا",
      "es": "Eslovaquia",
      "fr": "Slovaquie",
      "de": "Slowakei",
      "pt": "Eslováquia",
      "ru": "Словакия",
      "zh": "斯洛伐克",
      "ja": "スロバキア",
      "ko": "슬로바키아"
    }
  },
  {
    "code": "SI",
    "en": "Slovenia",
    "names": {
      "en": "Slovenia",
      "ar": "سلوفينيا",
      "es": "Eslovenia",
      "fr": "Slovénie",
      "de": "Slowenien",
      "pt": "Eslovênia",
      "ru": "Словения",
      "zh": "斯洛文尼亚",
      "ja": "スロベニア",
      "ko": "슬로베니아"
    }
  },
  {
    "code": "SB",
    "en": "Solomon Islands",
    "names": {
      "en": "Solomon Islands",
      "ar": "جزر سليمان",
      "es": "Islas Salomón",
      "fr": "Îles Salomon",
      "de": "Salomonen",
      "pt": "Ilhas Salomão",
      "ru": "Соломоновы о-ва",
      "zh": "所罗门群岛",
      "ja": "ソロモン諸島",
      "ko": "솔로몬 제도"
    }
  },
  {
    "code": "SO",
    "en": "Somalia",
    "names": {
      "en": "Somalia",
      "ar": "الصومال",
      "es": "Somalia",
      "fr": "Somalie",
      "de": "Somalia",
      "pt": "Somália",
      "ru": "Сомали",
      "zh": "索马里",
      "ja": "ソマリア",
      "ko": "소말리아"
    }
  },
  {
    "code": "ZA",
    "en": "South Africa",
    "names": {
      "en": "South Africa",
      "ar": "جنوب أفريقيا",
      "es": "Sudáfrica",
      "fr": "Afrique du Sud",
      "de": "Südafrika",
      "pt": "África do Sul",
      "ru": "Южно-Африканская Республика",
      "zh": "南非",
      "ja": "南アフリカ",
      "ko": "남아프리카"
    }
  },
  {
    "code": "KR",
    "en": "South Korea",
    "names": {
      "en": "South Korea",
      "ar": "كوريا الجنوبية",
      "es": "Corea del Sur",
      "fr": "Corée du Sud",
      "de": "Südkorea",
      "pt": "Coreia do Sul",
      "ru": "Республика Корея",
      "zh": "韩国",
      "ja": "韓国",
      "ko": "대한민국"
    }
  },
  {
    "code": "SS",
    "en": "South Sudan",
    "names": {
      "en": "South Sudan",
      "ar": "جنوب السودان",
      "es": "Sudán del Sur",
      "fr": "Soudan du Sud",
      "de": "Südsudan",
      "pt": "Sudão do Sul",
      "ru": "Южный Судан",
      "zh": "南苏丹",
      "ja": "南スーダン",
      "ko": "남수단"
    }
  },
  {
    "code": "ES",
    "en": "Spain",
    "names": {
      "en": "Spain",
      "ar": "إسبانيا",
      "es": "España",
      "fr": "Espagne",
      "de": "Spanien",
      "pt": "Espanha",
      "ru": "Испания",
      "zh": "西班牙",
      "ja": "スペイン",
      "ko": "스페인"
    }
  },
  {
    "code": "LK",
    "en": "Sri Lanka",
    "names": {
      "en": "Sri Lanka",
      "ar": "سريلانكا",
      "es": "Sri Lanka",
      "fr": "Sri Lanka",
      "de": "Sri Lanka",
      "pt": "Sri Lanka",
      "ru": "Шри-Ланка",
      "zh": "斯里兰卡",
      "ja": "スリランカ",
      "ko": "스리랑카"
    }
  },
  {
    "code": "SD",
    "en": "Sudan",
    "names": {
      "en": "Sudan",
      "ar": "السودان",
      "es": "Sudán",
      "fr": "Soudan",
      "de": "Sudan",
      "pt": "Sudão",
      "ru": "Судан",
      "zh": "苏丹",
      "ja": "スーダン",
      "ko": "수단"
    }
  },
  {
    "code": "SR",
    "en": "Suriname",
    "names": {
      "en": "Suriname",
      "ar": "سورينام",
      "es": "Surinam",
      "fr": "Suriname",
      "de": "Suriname",
      "pt": "Suriname",
      "ru": "Суринам",
      "zh": "苏里南",
      "ja": "スリナム",
      "ko": "수리남"
    }
  },
  {
    "code": "SE",
    "en": "Sweden",
    "names": {
      "en": "Sweden",
      "ar": "السويد",
      "es": "Suecia",
      "fr": "Suède",
      "de": "Schweden",
      "pt": "Suécia",
      "ru": "Швеция",
      "zh": "瑞典",
      "ja": "スウェーデン",
      "ko": "스웨덴"
    }
  },
  {
    "code": "CH",
    "en": "Switzerland",
    "names": {
      "en": "Switzerland",
      "ar": "سويسرا",
      "es": "Suiza",
      "fr": "Suisse",
      "de": "Schweiz",
      "pt": "Suíça",
      "ru": "Швейцария",
      "zh": "瑞士",
      "ja": "スイス",
      "ko": "스위스"
    }
  },
  {
    "code": "SY",
    "en": "Syria",
    "names": {
      "en": "Syria",
      "ar": "سوريا",
      "es": "Siria",
      "fr": "Syrie",
      "de": "Syrien",
      "pt": "Síria",
      "ru": "Сирия",
      "zh": "叙利亚",
      "ja": "シリア",
      "ko": "시리아"
    }
  },
  {
    "code": "TW",
    "en": "Taiwan",
    "names": {
      "en": "Taiwan",
      "ar": "تايوان",
      "es": "Taiwán",
      "fr": "Taïwan",
      "de": "Taiwan",
      "pt": "Taiwan",
      "ru": "Тайвань",
      "zh": "台湾",
      "ja": "台湾",
      "ko": "대만"
    }
  },
  {
    "code": "TJ",
    "en": "Tajikistan",
    "names": {
      "en": "Tajikistan",
      "ar": "طاجيكستان",
      "es": "Tayikistán",
      "fr": "Tadjikistan",
      "de": "Tadschikistan",
      "pt": "Tadjiquistão",
      "ru": "Таджикистан",
      "zh": "塔吉克斯坦",
      "ja": "タジキスタン",
      "ko": "타지키스탄"
    }
  },
  {
    "code": "TZ",
    "en": "Tanzania",
    "names": {
      "en": "Tanzania",
      "ar": "تنزانيا",
      "es": "Tanzania",
      "fr": "Tanzanie",
      "de": "Tansania",
      "pt": "Tanzânia",
      "ru": "Танзания",
      "zh": "坦桑尼亚",
      "ja": "タンザニア",
      "ko": "탄자니아"
    }
  },
  {
    "code": "TH",
    "en": "Thailand",
    "names": {
      "en": "Thailand",
      "ar": "تايلاند",
      "es": "Tailandia",
      "fr": "Thaïlande",
      "de": "Thailand",
      "pt": "Tailândia",
      "ru": "Таиланд",
      "zh": "泰国",
      "ja": "タイ",
      "ko": "태국"
    }
  },
  {
    "code": "TL",
    "en": "Timor-Leste",
    "names": {
      "en": "Timor-Leste",
      "ar": "تيمور - ليشتي",
      "es": "Timor-Leste",
      "fr": "Timor oriental",
      "de": "Timor-Leste",
      "pt": "Timor-Leste",
      "ru": "Восточный Тимор",
      "zh": "东帝汶",
      "ja": "東ティモール",
      "ko": "동티모르"
    }
  },
  {
    "code": "TG",
    "en": "Togo",
    "names": {
      "en": "Togo",
      "ar": "توغو",
      "es": "Togo",
      "fr": "Togo",
      "de": "Togo",
      "pt": "Togo",
      "ru": "Того",
      "zh": "多哥",
      "ja": "トーゴ",
      "ko": "토고"
    }
  },
  {
    "code": "TO",
    "en": "Tonga",
    "names": {
      "en": "Tonga",
      "ar": "تونغا",
      "es": "Tonga",
      "fr": "Tonga",
      "de": "Tonga",
      "pt": "Tonga",
      "ru": "Тонга",
      "zh": "汤加",
      "ja": "トンガ",
      "ko": "통가"
    }
  },
  {
    "code": "TT",
    "en": "Trinidad and Tobago",
    "names": {
      "en": "Trinidad and Tobago",
      "ar": "ترينيداد وتوباغو",
      "es": "Trinidad y Tobago",
      "fr": "Trinité-et-Tobago",
      "de": "Trinidad und Tobago",
      "pt": "Trinidad e Tobago",
      "ru": "Тринидад и Тобаго",
      "zh": "特立尼达和多巴哥",
      "ja": "トリニダード・トバゴ",
      "ko": "트리니다드 토바고"
    }
  },
  {
    "code": "TN",
    "en": "Tunisia",
    "names": {
      "en": "Tunisia",
      "ar": "تونس",
      "es": "Túnez",
      "fr": "Tunisie",
      "de": "Tunesien",
      "pt": "Tunísia",
      "ru": "Тунис",
      "zh": "突尼斯",
      "ja": "チュニジア",
      "ko": "튀니지"
    }
  },
  {
    "code": "TR",
    "en": "Turkey",
    "names": {
      "en": "Turkey",
      "ar": "تركيا",
      "es": "Turquía",
      "fr": "Turquie",
      "de": "Türkei",
      "pt": "Turquia",
      "ru": "Турция",
      "zh": "土耳其",
      "ja": "トルコ",
      "ko": "튀르키예"
    }
  },
  {
    "code": "TM",
    "en": "Turkmenistan",
    "names": {
      "en": "Turkmenistan",
      "ar": "تركمانستان",
      "es": "Turkmenistán",
      "fr": "Turkménistan",
      "de": "Turkmenistan",
      "pt": "Turcomenistão",
      "ru": "Туркменистан",
      "zh": "土库曼斯坦",
      "ja": "トルクメニスタン",
      "ko": "투르크메니스탄"
    }
  },
  {
    "code": "TV",
    "en": "Tuvalu",
    "names": {
      "en": "Tuvalu",
      "ar": "توفالو",
      "es": "Tuvalu",
      "fr": "Tuvalu",
      "de": "Tuvalu",
      "pt": "Tuvalu",
      "ru": "Тувалу",
      "zh": "图瓦卢",
      "ja": "ツバル",
      "ko": "투발루"
    }
  },
  {
    "code": "UG",
    "en": "Uganda",
    "names": {
      "en": "Uganda",
      "ar": "أوغندا",
      "es": "Uganda",
      "fr": "Ouganda",
      "de": "Uganda",
      "pt": "Uganda",
      "ru": "Уганда",
      "zh": "乌干达",
      "ja": "ウガンダ",
      "ko": "우간다"
    }
  },
  {
    "code": "UA",
    "en": "Ukraine",
    "names": {
      "en": "Ukraine",
      "ar": "أوكرانيا",
      "es": "Ucrania",
      "fr": "Ukraine",
      "de": "Ukraine",
      "pt": "Ucrânia",
      "ru": "Украина",
      "zh": "乌克兰",
      "ja": "ウクライナ",
      "ko": "우크라이나"
    }
  },
  {
    "code": "AE",
    "en": "United Arab Emirates",
    "names": {
      "en": "United Arab Emirates",
      "ar": "الإمارات العربية المتحدة",
      "es": "Emiratos Árabes Unidos",
      "fr": "Émirats arabes unis",
      "de": "Vereinigte Arabische Emirate",
      "pt": "Emirados Árabes Unidos",
      "ru": "ОАЭ",
      "zh": "阿拉伯联合酋长国",
      "ja": "アラブ首長国連邦",
      "ko": "아랍에미리트"
    }
  },
  {
    "code": "GB",
    "en": "United Kingdom",
    "names": {
      "en": "United Kingdom",
      "ar": "المملكة المتحدة",
      "es": "Reino Unido",
      "fr": "Royaume-Uni",
      "de": "Vereinigtes Königreich",
      "pt": "Reino Unido",
      "ru": "Великобритания",
      "zh": "英国",
      "ja": "イギリス",
      "ko": "영국"
    }
  },
  {
    "code": "US",
    "en": "United States",
    "names": {
      "en": "United States",
      "ar": "الولايات المتحدة",
      "es": "Estados Unidos",
      "fr": "États-Unis",
      "de": "Vereinigte Staaten",
      "pt": "Estados Unidos",
      "ru": "Соединенные Штаты",
      "zh": "美国",
      "ja": "アメリカ合衆国",
      "ko": "미국"
    }
  },
  {
    "code": "UY",
    "en": "Uruguay",
    "names": {
      "en": "Uruguay",
      "ar": "أورغواي",
      "es": "Uruguay",
      "fr": "Uruguay",
      "de": "Uruguay",
      "pt": "Uruguai",
      "ru": "Уругвай",
      "zh": "乌拉圭",
      "ja": "ウルグアイ",
      "ko": "우루과이"
    }
  },
  {
    "code": "UZ",
    "en": "Uzbekistan",
    "names": {
      "en": "Uzbekistan",
      "ar": "أوزبكستان",
      "es": "Uzbekistán",
      "fr": "Ouzbékistan",
      "de": "Usbekistan",
      "pt": "Uzbequistão",
      "ru": "Узбекистан",
      "zh": "乌兹别克斯坦",
      "ja": "ウズベキスタン",
      "ko": "우즈베키스탄"
    }
  },
  {
    "code": "VU",
    "en": "Vanuatu",
    "names": {
      "en": "Vanuatu",
      "ar": "فانواتو",
      "es": "Vanuatu",
      "fr": "Vanuatu",
      "de": "Vanuatu",
      "pt": "Vanuatu",
      "ru": "Вануату",
      "zh": "瓦努阿图",
      "ja": "バヌアツ",
      "ko": "바누아투"
    }
  },
  {
    "code": "VA",
    "en": "Vatican City",
    "names": {
      "en": "Vatican City",
      "ar": "الفاتيكان",
      "es": "Ciudad del Vaticano",
      "fr": "Vatican",
      "de": "Vatikanstadt",
      "pt": "Cidade do Vaticano",
      "ru": "Ватикан",
      "zh": "梵蒂冈",
      "ja": "バチカン市国",
      "ko": "바티칸 시국"
    }
  },
  {
    "code": "VE",
    "en": "Venezuela",
    "names": {
      "en": "Venezuela",
      "ar": "فنزويلا",
      "es": "Venezuela",
      "fr": "Venezuela",
      "de": "Venezuela",
      "pt": "Venezuela",
      "ru": "Венесуэла",
      "zh": "委内瑞拉",
      "ja": "ベネズエラ",
      "ko": "베네수엘라"
    }
  },
  {
    "code": "VN",
    "en": "Vietnam",
    "names": {
      "en": "Vietnam",
      "ar": "فيتنام",
      "es": "Vietnam",
      "fr": "Viêt Nam",
      "de": "Vietnam",
      "pt": "Vietnã",
      "ru": "Вьетнам",
      "zh": "越南",
      "ja": "ベトナム",
      "ko": "베트남"
    }
  },
  {
    "code": "YE",
    "en": "Yemen",
    "names": {
      "en": "Yemen",
      "ar": "اليمن",
      "es": "Yemen",
      "fr": "Yémen",
      "de": "Jemen",
      "pt": "Iêmen",
      "ru": "Йемен",
      "zh": "也门",
      "ja": "イエメン",
      "ko": "예멘"
    }
  },
  {
    "code": "ZM",
    "en": "Zambia",
    "names": {
      "en": "Zambia",
      "ar": "زامبيا",
      "es": "Zambia",
      "fr": "Zambie",
      "de": "Sambia",
      "pt": "Zâmbia",
      "ru": "Замбия",
      "zh": "赞比亚",
      "ja": "ザンビア",
      "ko": "잠비아"
    }
  },
  {
    "code": "ZW",
    "en": "Zimbabwe",
    "names": {
      "en": "Zimbabwe",
      "ar": "زيمبابوي",
      "es": "Zimbabue",
      "fr": "Zimbabwe",
      "de": "Simbabwe",
      "pt": "Zimbábue",
      "ru": "Зимбабве",
      "zh": "津巴布韦",
      "ja": "ジンバブエ",
      "ko": "짐바브웨"
    }
  }
];

  const BY_CODE = Object.create(null);
  for (const c of COUNTRIES) BY_CODE[c.code] = c;

  function isValidCode(code) {
    if (typeof code !== 'string') return false;
    return !!BY_CODE[code.trim().toUpperCase()];
  }

  function normalizeCode(code) {
    if (typeof code !== 'string') return null;
    const up = code.trim().toUpperCase();
    return BY_CODE[up] ? up : null;
  }

  function getCountry(code) {
    const c = normalizeCode(code);
    return c ? BY_CODE[c] : null;
  }

  function getName(code, lang) {
    const item = getCountry(code);
    if (!item) return '';
    return (item.names && (item.names[lang] || item.names.en)) || item.en;
  }

  function getFlagPath(code) {
    const c = normalizeCode(code);
    return c ? ('flags/' + c.toLowerCase() + '.svg') : '';
  }

  function searchCountries(query, lang) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return COUNTRIES;
    return COUNTRIES.filter(c => {
      if (c.code.toLowerCase() === q) return true;
      const locName = ((c.names && c.names[lang]) || c.en).toLowerCase();
      return locName.includes(q) || c.en.toLowerCase().includes(q);
    });
  }

  return {
    COUNT: COUNTRIES.length,
    COUNTRIES,
    isValidCode,
    normalizeCode,
    getCountry,
    getName,
    getFlagPath,
    searchCountries
  };
});
