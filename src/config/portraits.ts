/**
 * One fixed photo per person for the rings, so a ring shows the person rather than whichever story
 * photo is newest. All are from Wikimedia Commons (the lead photo of the person's Wikipedia
 * article, checked 2026-12-21), hotlinked and credited at /about/#photos, which their licenses
 * require. Someone without an entry here keeps a photo from their own stories.
 *
 * Adults only, like src/config/people.ts.
 */
export interface Portrait {
  /** 250 px Commons thumbnail. */
  url: string;
  by: string;
  license: string;
  /** Absent for public-domain photos. */
  licenseUrl?: string;
  /** The photo's Commons page. */
  page: string;
}

export const PORTRAITS: Readonly<Record<string, Portrait>> = {
  "Steve Sarkisian": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/84/Steve_Sarkisian_2024_%28cropped%29.jpg/250px-Steve_Sarkisian_2024_%28cropped%29.jpg",
    by: "Maize & Blue Nation", license: "CC BY 2.0", licenseUrl: "https://creativecommons.org/licenses/by/2.0",
    page: "https://commons.wikimedia.org/wiki/File:Steve_Sarkisian_2024_(cropped).jpg",
  },
  "Arch Manning": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a1/UT_QB_Arch_Manning_20261121_1080px_%28cropped%29.jpg/250px-UT_QB_Arch_Manning_20261121_1080px_%28cropped%29.jpg",
    by: "Johntex", license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0",
    page: "https://commons.wikimedia.org/wiki/File:UT_QB_Arch_Manning_20261121_1080px_(cropped).jpg",
  },
  "Will Muschamp": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c3/Will_Muschamp.jpg/250px-Will_Muschamp.jpg",
    by: "Enoch Lai", license: "CC BY 3.0", licenseUrl: "https://creativecommons.org/licenses/by/3.0",
    page: "https://commons.wikimedia.org/wiki/File:Will_Muschamp.jpg",
  },
  "Chris Del Conte": {
    url: "https://upload.wikimedia.org/wikipedia/commons/a/ac/Chris_Del_Conte_2017_%28cropped%29.webp",
    by: "Petty Officer 2nd Class Jonathan Colon", license: "Public domain",
    page: "https://commons.wikimedia.org/wiki/File:Chris_Del_Conte_2017_(cropped).webp",
  },
  "Sean Miller": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/1e/Head_Coach_Sean_Miller_against_UMKC.jpg/250px-Head_Coach_Sean_Miller_against_UMKC.jpg",
    by: "BBOH71", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    page: "https://commons.wikimedia.org/wiki/File:Head_Coach_Sean_Miller_against_UMKC.jpg",
  },
  "Vic Schaefer": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/72/Vic_Schaefer.jpg/250px-Vic_Schaefer.jpg",
    by: "GamecockCentral", license: "CC BY 2.0", licenseUrl: "https://creativecommons.org/licenses/by/2.0",
    page: "https://commons.wikimedia.org/wiki/File:Vic_Schaefer.jpg",
  },
  "Jim Schlossnagle": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/90/Jim_Schlossnagle.jpg/250px-Jim_Schlossnagle.jpg",
    by: "Johntex", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    page: "https://commons.wikimedia.org/wiki/File:Jim_Schlossnagle.jpg",
  },
  "Vince Young": {
    url: "https://upload.wikimedia.org/wikipedia/commons/2/25/Vince-Young.jpg",
    by: "elaine y from Austin", license: "CC BY-SA 2.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/2.0",
    page: "https://commons.wikimedia.org/wiki/File:Vince-Young.jpg",
  },
  "Mack Brown": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/8f/Mack_Brown_UNC_%28cropped%29_%28cropped%29.jpg/250px-Mack_Brown_UNC_%28cropped%29_%28cropped%29.jpg",
    by: "Bcollege6879", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    page: "https://commons.wikimedia.org/wiki/File:Mack_Brown_UNC_(cropped)_(cropped).jpg",
  },
  "Colt McCoy": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/5/56/Colt_McCoy_2017_%28cropped%29.jpg/250px-Colt_McCoy_2017_%28cropped%29.jpg",
    by: "Keith Allison", license: "CC BY-SA 2.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/2.0",
    page: "https://commons.wikimedia.org/wiki/File:Colt_McCoy_2017_(cropped).jpg",
  },
  "Earl Campbell": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/2e/Earl_campbell_shaggybevo.jpg/250px-Earl_campbell_shaggybevo.jpg",
    by: "TankedBevo of ShaggyBevo.com", license: "CC BY 2.5", licenseUrl: "https://creativecommons.org/licenses/by/2.5",
    page: "https://commons.wikimedia.org/wiki/File:Earl_campbell_shaggybevo.jpg",
  },
  "Ricky Williams": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/8c/Ricky_Williams_February_2020.jpg/250px-Ricky_Williams_February_2020.jpg",
    by: "I Mertex I", license: "CC0", licenseUrl: "http://creativecommons.org/publicdomain/zero/1.0/deed.en",
    page: "https://commons.wikimedia.org/wiki/File:Ricky_Williams_February_2020.jpg",
  },
  "Kevin Durant": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d3/Kevin_Durant%2C_Paris_2024_%28cropped%29.jpg/250px-Kevin_Durant%2C_Paris_2024_%28cropped%29.jpg",
    by: "Clément Bardot", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    page: "https://commons.wikimedia.org/wiki/File:Kevin_Durant,_Paris_2024_(cropped).jpg",
  },
  "Justin Tucker": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/18/Justin_Tucker_JUL2024_%2853880733153%29.jpg/250px-Justin_Tucker_JUL2024_%2853880733153%29.jpg",
    by: "Maryland GovPics", license: "CC BY 2.0", licenseUrl: "https://creativecommons.org/licenses/by/2.0",
    page: "https://commons.wikimedia.org/wiki/File:Justin_Tucker_JUL2024_(53880733153).jpg",
  },
  "Sam Ehlinger": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/17/Sam_Ehlinger_Commanders-Colts_2022_%28cropped%29.jpg/250px-Sam_Ehlinger_Commanders-Colts_2022_%28cropped%29.jpg",
    by: "All-Pro Reels", license: "CC BY-SA 2.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/2.0",
    page: "https://commons.wikimedia.org/wiki/File:Sam_Ehlinger_Commanders-Colts_2022_(cropped).jpg",
  },
  "Bijan Robinson": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e2/Bijan_Robinson_2025.jpg/250px-Bijan_Robinson_2025.jpg",
    by: "All-Pro Reels", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    page: "https://commons.wikimedia.org/wiki/File:Bijan_Robinson_2025.jpg",
  },
  "Quinn Ewers": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/7a/Quinn_Ewers_College_Football_25.png/250px-Quinn_Ewers_College_Football_25.png",
    by: "MMG", license: "CC BY 3.0", licenseUrl: "https://creativecommons.org/licenses/by/3.0",
    page: "https://commons.wikimedia.org/wiki/File:Quinn_Ewers_College_Football_25.png",
  },
  "Xavier Worthy": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d5/Xavier_Worthy_Chiefs_Training_Camp_2025_%28cropped%29.jpg/250px-Xavier_Worthy_Chiefs_Training_Camp_2025_%28cropped%29.jpg",
    by: "Staff Sgt. Joshua Hastings", license: "Public domain",
    page: "https://commons.wikimedia.org/wiki/File:Xavier_Worthy_Chiefs_Training_Camp_2025_(cropped).jpg",
  },
  "Jahdae Barron": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/70/Jahdae_Barron_%28cropped%29.jpg/250px-Jahdae_Barron_%28cropped%29.jpg",
    by: "Maize & Blue Nation", license: "CC BY 2.0", licenseUrl: "https://creativecommons.org/licenses/by/2.0",
    page: "https://commons.wikimedia.org/wiki/File:Jahdae_Barron_(cropped).jpg",
  },
  "Kelvin Banks Jr.": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/84/Kelvin_Banks_Jr.jpg/250px-Kelvin_Banks_Jr.jpg",
    by: "Maize & Blue Nation", license: "CC BY 2.0", licenseUrl: "https://creativecommons.org/licenses/by/2.0",
    page: "https://commons.wikimedia.org/wiki/File:Kelvin_Banks_Jr.jpg",
  },
  "Matthew Golden": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/86/Matthew_Golden_September_2025.jpg/250px-Matthew_Golden_September_2025.jpg",
    by: "All-Pro Reels", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    page: "https://commons.wikimedia.org/wiki/File:Matthew_Golden_September_2025.jpg",
  },
  "T'Vondre Sweat": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/62/2024_Titans_Rookie_Mini-Camp_T%27Vondre_Sweat_%28cropped%29.png/250px-2024_Titans_Rookie_Mini-Camp_T%27Vondre_Sweat_%28cropped%29.png",
    by: "Tennessee Titans", license: "CC BY 3.0", licenseUrl: "https://creativecommons.org/licenses/by/3.0",
    page: "https://commons.wikimedia.org/wiki/File:2024_Titans_Rookie_Mini-Camp_T%27Vondre_Sweat_(cropped).png",
  },
  "Adonai Mitchell": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/12/2026_NYJ_Media_-_Adonai_Mitchell.png/250px-2026_NYJ_Media_-_Adonai_Mitchell.png",
    by: "New York Jets", license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0",
    page: "https://commons.wikimedia.org/wiki/File:2026_NYJ_Media_-_Adonai_Mitchell.png",
  },
  "Scottie Scheffler": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/ef/Scottie_Scheffler_Ryder_Cup_2025_%28cropped%29.jpg/250px-Scottie_Scheffler_Ryder_Cup_2025_%28cropped%29.jpg",
    by: "Bryan Berlin", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    page: "https://commons.wikimedia.org/wiki/File:Scottie_Scheffler_Ryder_Cup_2025_(cropped).jpg",
  },
  "Jordan Spieth": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b1/Jordan_Spieth_Travelers-092_%28cropped%29.jpg/250px-Jordan_Spieth_Travelers-092_%28cropped%29.jpg",
    by: "Bryan Berlin", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    page: "https://commons.wikimedia.org/wiki/File:Jordan_Spieth_Travelers-092_(cropped).jpg",
  },
  "Ben Crenshaw": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/5/55/Ben_Crenshaw_%283969519739%29_in_2009_%283x4_cropped%29.jpg/250px-Ben_Crenshaw_%283969519739%29_in_2009_%283x4_cropped%29.jpg",
    by: "Keith Allison", license: "CC BY-SA 2.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/2.0",
    page: "https://commons.wikimedia.org/wiki/File:Ben_Crenshaw_(3969519739)_in_2009_(3x4_cropped).jpg",
  },
  "Tom Kite": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/00/TomKite.jpg/250px-TomKite.jpg",
    by: "Ted Van Pelt", license: "CC BY 2.0", licenseUrl: "https://creativecommons.org/licenses/by/2.0",
    page: "https://commons.wikimedia.org/wiki/File:TomKite.jpg",
  },
  "Roger Clemens": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/6d/Roger_Clemens_2025.jpg/250px-Roger_Clemens_2025.jpg",
    by: "YES Network", license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0",
    page: "https://commons.wikimedia.org/wiki/File:Roger_Clemens_2025.jpg",
  },
  "Huston Street": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/23/Huston_Street_on_May_16%2C_2015.jpg/250px-Huston_Street_on_May_16%2C_2015.jpg",
    by: "Keith Allison", license: "CC BY-SA 2.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/2.0",
    page: "https://commons.wikimedia.org/wiki/File:Huston_Street_on_May_16,_2015.jpg",
  },
  "Cat Osterman": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0b/Cat_Osterman.jpg/250px-Cat_Osterman.jpg",
    by: "palmsrick", license: "CC BY 2.0", licenseUrl: "https://creativecommons.org/licenses/by/2.0",
    page: "https://commons.wikimedia.org/wiki/File:Cat_Osterman.jpg",
  },
  "Clarissa Davis": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/96/Clarissa_Davis%2C_1987_%28cropped%29.JPEG/250px-Clarissa_Davis%2C_1987_%28cropped%29.JPEG",
    by: "Steve McGill", license: "Public domain",
    page: "https://commons.wikimedia.org/wiki/File:Clarissa_Davis,_1987_(cropped).JPEG",
  },
  "LaMarcus Aldridge": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c8/LaMarcus_Aldridge_%2851830745547%29_%28cropped%29.jpg/250px-LaMarcus_Aldridge_%2851830745547%29_%28cropped%29.jpg",
    by: "Erik Drost", license: "CC BY 2.0", licenseUrl: "https://creativecommons.org/licenses/by/2.0",
    page: "https://commons.wikimedia.org/wiki/File:LaMarcus_Aldridge_(51830745547)_(cropped).jpg",
  },
  "Sanya Richards-Ross": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/6d/SanyaRichardsRossRelayLondon2012.jpg/250px-SanyaRichardsRossRelayLondon2012.jpg",
    by: "Citizen59", license: "CC BY-SA 3.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0",
    page: "https://commons.wikimedia.org/wiki/File:SanyaRichardsRossRelayLondon2012.jpg",
  },
  "Ryan Crouser": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/5/59/Ryan_Crouser_2019_%28cropped%29.jpg/250px-Ryan_Crouser_2019_%28cropped%29.jpg",
    by: "jenaragon94", license: "CC BY 2.0", licenseUrl: "https://creativecommons.org/licenses/by/2.0",
    page: "https://commons.wikimedia.org/wiki/File:Ryan_Crouser_2019_(cropped).jpg",
  },
  "Tara Davis-Woodhall": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Tara_Davis-Woodhall_%28USA%29_2018.jpg/250px-Tara_Davis-Woodhall_%28USA%29_2018.jpg",
    by: "jenaragon94", license: "CC BY 2.0", licenseUrl: "https://creativecommons.org/licenses/by/2.0",
    page: "https://commons.wikimedia.org/wiki/File:Tara_Davis-Woodhall_(USA)_2018.jpg",
  },
  "Townley Haas": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/4a/Townley_Haas_%28swimmer%29.jpg/250px-Townley_Haas_%28swimmer%29.jpg",
    by: "Fernando Frazão/Agência Brasil", license: "CC BY 3.0 br", licenseUrl: "https://creativecommons.org/licenses/by/3.0/br/deed.en",
    page: "https://commons.wikimedia.org/wiki/File:Townley_Haas_(swimmer).jpg",
  },
  "Lulu Sun": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/5/5e/Sun_WMQ26_%2813%29_%2855467376470%29.jpg/250px-Sun_WMQ26_%2813%29_%2855467376470%29.jpg",
    by: "si.robi", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    page: "https://commons.wikimedia.org/wiki/File:Sun_WMQ26_(13)_(55467376470).jpg",
  },
  "Peyton Stearns": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/00/Peyton_Stearns_%282024_DC_Open%29_03_%28cropped%29.jpg/250px-Peyton_Stearns_%282024_DC_Open%29_03_%28cropped%29.jpg",
    by: "Hameltion", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    page: "https://commons.wikimedia.org/wiki/File:Peyton_Stearns_(2024_DC_Open)_03_(cropped).jpg",
  },
  "Julia Grosso": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a1/Julia_Grosso_Gotham_v_Chicago_25_September_2026-007_%28cropped%29.jpg/250px-Julia_Grosso_Gotham_v_Chicago_25_September_2026-007_%28cropped%29.jpg",
    by: "Bryan Berlin", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    page: "https://commons.wikimedia.org/wiki/File:Julia_Grosso_Gotham_v_Chicago_25_September_2026-007_(cropped).jpg",
  },
  "Trinity Byars": {
    url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/42/Trinity_Byars_15_FW_San_Diego_Wave_FC_08022026_vs_Washington_Spirit_on_August%2C_2%2C_2026_087.jpg/250px-Trinity_Byars_15_FW_San_Diego_Wave_FC_08022026_vs_Washington_Spirit_on_August%2C_2%2C_2026_087.jpg",
    by: "John Manard", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    page: "https://commons.wikimedia.org/wiki/File:Trinity_Byars_15_FW_San_Diego_Wave_FC_08022026_vs_Washington_Spirit_on_August,_2,_2026_087.jpg",
  },
};
