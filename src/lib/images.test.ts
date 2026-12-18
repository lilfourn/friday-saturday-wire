import { describe, expect, it } from "vitest";
import {
  deniedImage,
  genericImageKeys,
  imageKey,
  imageOrigin,
  imageSources,
  preconnectOrigins,
  QUICK_IMAGE_SIZES,
  resizedImageUrl,
  withoutGenericImages,
} from "./images";

const BON = "https://platform.burntorangenation.com/wp-content/uploads/sites/53/2026/12/a.jpg?quality=90&strip=all&crop=0,0,100,100";
const BON_Q75 = "https://platform.burntorangenation.com/wp-content/uploads/sites/53/2026/12/a.jpg?quality=75&strip=all&crop=0,0,100,100";
const MINUTE_MEDIA =
  "https://images2.minutemediacdn.com/image/upload/c_crop,w_6139,h_3453,x_0,y_178/c_fill,w_2880,ar_16:9,f_auto,q_auto,g_auto/images/GettyImages/mmsport/245/01m9zsaksb27zb2sxqjd.jpg";
const SIDEARM =
  "https://texaslonghorns.com/common/controls/image_handler.aspx?thumb_prefix=rp_system&image_path=/images/2026/12/16/SAM07378.jpeg";
const SIMPLECAST =
  "https://image.simplecastcdn.com/images/657198a0-133d-430c-9d4c-15c713456500/4651e7df-7183-4661-a732-958353d5b08d/3000x3000/insidetexas_main_logo.png?aid=rss_feed";
const SPREAKER =
  "https://d3wo5wojvuv7l.cloudfront.net/t_rss_itunes_square_1400/images.spreaker.com/original/e18772557216d32d63e4b1d1d6b6b742.jpg";
const NYT_ATHLETIC =
  "https://static01.nyt.com/athletic/uploads/wp/2026/12/15132845/GettyImages-2309426758-scaled.jpg";
const ON3 =
  "https://on3static.com/cdn-cgi/image/height=630,width=1200,quality=90,fit=cover/uploads/dev/assets/cms/2026/10/17151323/texas-3.png";
const TEGNA =
  "https://media.tegna-media.com/assets/KVUE/images/e516762e-7ce1-4e5c-9f2d-8b1930a27f4f/20261215T214219/e516762e-7ce1-4e5c-9f2d-8b1930a27f4f_750x422.jpg";
const AUDACY =
  "https://www.audacy.com/media-library/sec-championship-football.jpg?id=68846389&width=1245&height=700&coordinates=0%2C260%2C0%2C261";
const REBELMOUSE =
  "https://assets.rebelmouse.io/eyJ0eXAi/img.jpg?width=1500&height=2000&coordinates=500%2C0%2C500%2C0";
const CBS_AUSTIN =
  "https://cbsaustin.com/resources/media2/16x9/1920/986/center/90/c7a21ab2-cfd4-4321-af9e-6218a41ad546.png";
const CBS_SPORTS =
  "https://sportshub.cbsistatic.com/i/2026/12/10/e1078a03-013e-4628-932a-fc421f898ecb/texas.jpg";
const CFN =
  "https://collegefootballnews.com/.image/NjE6MDAwMDAwMDAwMDQ5Nzk1/ncaa-football-texas-at-oklahoma.jpg?profile=rss&x=50&y=29";
const WMSPORTS =
  "https://gsp-image-cdn.wmsports.io/cms/prod/bleacher-report/getty_images/2026-12/2307815765_large_cropped.jpg";
const ESPN =
  "https://a2.espncdn.com/combiner/i?img=%2Fphoto%2F2026%2F1215%2Fr1760400_1296x729_16%2D9.jpg";

describe("resizedImageUrl", () => {
  it("adds Photon width, quality=75, and strip=all to allowlisted WordPress hosts", () => {
    expect(resizedImageUrl(BON, 240)).toBe(`${BON_Q75}&w=240`);
    expect(resizedImageUrl("https://www.kxan.com/wp-content/uploads/x.jpg", 240)).toBe(
      "https://www.kxan.com/wp-content/uploads/x.jpg?w=240&quality=75&strip=all",
    );
  });

  it("replaces an existing Photon width and handles hash fragments cleanly", () => {
    expect(resizedImageUrl("https://www.kxan.com/wp-content/uploads/x.jpg?w=900", 240)).toBe(
      "https://www.kxan.com/wp-content/uploads/x.jpg?w=240&quality=75&strip=all",
    );
    expect(resizedImageUrl("https://www.kxan.com/wp-content/uploads/x.jpg#hero", 400)).toBe(
      "https://www.kxan.com/wp-content/uploads/x.jpg?w=400&quality=75&strip=all",
    );
  });

  it("skips Photon resizing when resize= or fixed h=+crop=1 would distort", () => {
    expect(resizedImageUrl("https://www.kxan.com/wp-content/uploads/x.jpg?resize=1200,675", 400)).toBeNull();
    expect(resizedImageUrl("https://www.kxan.com/wp-content/uploads/x.jpg?w=1200&h=675&crop=1", 400)).toBeNull();
  });

  it("resizes Minute Media, SIDEARM (direct), Simplecast, Spreaker, NYT Athletic, On3, TEGNA, Audacy, RebelMouse, CBS Austin, CBS Sports, CFN, WMSports, and ESPN", () => {
    expect(resizedImageUrl(MINUTE_MEDIA, 960)).toBe(MINUTE_MEDIA.replace("/c_fill,w_2880", "/c_fill,w_960"));
    const sidearmSrc = encodeURIComponent("https://dxbhsrqyrr690.cloudfront.net/sidearm.nextgen.sites/texassports_com/images/2026/12/16/SAM07378.jpeg");
    expect(resizedImageUrl(SIDEARM, 720)).toBe(`https://images.sidearmdev.com/resize?url=${sidearmSrc}&width=720&type=webp`);
    expect(resizedImageUrl("https://texaslonghorns.com/images/2026/12/16/SAM07378.jpeg", 400)).toBe(
      `https://images.sidearmdev.com/resize?url=${sidearmSrc}&width=400&type=webp`,
    );
    expect(resizedImageUrl(SIMPLECAST, 200)).toBe(SIMPLECAST.replace("/3000x3000/", "/200x200/"));
    expect(resizedImageUrl(SIMPLECAST, 240)).toBe(SIMPLECAST.replace("/3000x3000/", "/200x200/"));
    expect(resizedImageUrl(SIMPLECAST, 400)).toBe(SIMPLECAST.replace("/3000x3000/", "/300x300/"));
    expect(resizedImageUrl(SIMPLECAST, 1440)).toBe(SIMPLECAST.replace("/3000x3000/", "/300x300/"));
    expect(resizedImageUrl(SPREAKER, 200)).toBe(SPREAKER.replace("/t_rss_itunes_square_1400/", "/t_square_limited_160/"));
    expect(resizedImageUrl(SPREAKER, 400)).toBe(SPREAKER.replace("/t_rss_itunes_square_1400/", "/t_square_limited_320/"));
    expect(resizedImageUrl(SPREAKER, 720)).toBe(SPREAKER.replace("/t_rss_itunes_square_1400/", "/t_square_limited_480/"));
    expect(resizedImageUrl(NYT_ATHLETIC, 720)).toBe(`${NYT_ATHLETIC}?width=720&quality=75&auto=webp`);
    expect(resizedImageUrl(ON3, 400)).toBe(
      "https://on3static.com/cdn-cgi/image/width=400,quality=75,fit=cover,format=auto/uploads/dev/assets/cms/2026/10/17151323/texas-3.png",
    );
    expect(resizedImageUrl(TEGNA, 240)).toBe(TEGNA.replace("_750x422.jpg", "_360x203.jpg"));
    expect(resizedImageUrl(TEGNA, 400)).toBe(TEGNA.replace("_750x422.jpg", "_360x203.jpg"));
    expect(resizedImageUrl(TEGNA, 720)).toBe(TEGNA);
    expect(resizedImageUrl(TEGNA, 1140)).toBe(TEGNA.replace("_750x422.jpg", "_1140x641.jpg"));
    expect(resizedImageUrl(TEGNA, 2400)).toBe(TEGNA.replace("_750x422.jpg", "_1920x1080.jpg"));
    expect(resizedImageUrl(TEGNA.replace("_750x422.jpg", "_1140x641.jpg"), 400)).toBeNull();
    expect(resizedImageUrl(AUDACY, 400)).toBe(
      "https://www.audacy.com/media-library/sec-championship-football.jpg?id=68846389&width=400&coordinates=0%2C260%2C0%2C261&quality=75",
    );
    expect(resizedImageUrl(REBELMOUSE, 400)).toBe(
      "https://assets.rebelmouse.io/eyJ0eXAi/img.jpg?width=400&coordinates=500%2C0%2C500%2C0&quality=75",
    );
    expect(resizedImageUrl(CBS_AUSTIN, 400)).toBe(
      "https://cbsaustin.com/resources/media2/16x9/1920/400/center/75/c7a21ab2-cfd4-4321-af9e-6218a41ad546.png",
    );
    expect(resizedImageUrl(CBS_AUSTIN, 2400)).toBe(
      "https://cbsaustin.com/resources/media2/16x9/1920/1920/center/75/c7a21ab2-cfd4-4321-af9e-6218a41ad546.png",
    );
    expect(resizedImageUrl(CBS_SPORTS, 400)).toBe(`${CBS_SPORTS}?width=400&quality=75`);
    expect(resizedImageUrl(CFN, 400)).toBe(
      "https://collegefootballnews.com/.image/c_limit,w_400/NjE6MDAwMDAwMDAwMDQ5Nzk1/ncaa-football-texas-at-oklahoma.jpg",
    );
    expect(resizedImageUrl(WMSPORTS, 128)).toBe(`${WMSPORTS}?w=128`);
    expect(resizedImageUrl(WMSPORTS, 400)).toBe(`${WMSPORTS}?w=384`);
    expect(resizedImageUrl(WMSPORTS, 720)).toBe(`${WMSPORTS}?w=960`);
    expect(resizedImageUrl(WMSPORTS, 1200)).toBe(`${WMSPORTS}?w=1200`);
    expect(resizedImageUrl(WMSPORTS, 2400)).toBe(`${WMSPORTS}?w=1600`);
    expect(resizedImageUrl(ESPN, 400)).toBe(`${ESPN}&w=400&cquality=75`);
    expect(resizedImageUrl(ESPN, 2400)).toBe(`${ESPN}&w=2000&cquality=75`);
  });

  it("leaves non-Photon WordPress, raw S3, signed Substack, and other unverified hosts untouched", () => {
    expect(resizedImageUrl("https://thedailytexan.com/wp-content/uploads/2026/12/a.jpg", 400)).toBeNull();
    expect(
      resizedImageUrl("https://s3.us-west-2.amazonaws.com/orangebloods-static.com/wp-content/uploads/2026/10/a.jpg", 400),
    ).toBeNull();
    expect(resizedImageUrl("https://westlakefeatherduster.com/wp-content/uploads/2026/12/a.jpg", 400)).toBeNull();
    expect(resizedImageUrl("https://austinhornsfan.com/wp-content/uploads/2026/12/a.png", 400)).toBeNull();
    expect(
      resizedImageUrl(
        "https://substackcdn.com/image/fetch/$s_!KIw1!,w_1456,c_limit/https%3A%2F%2Fexample.com%2Fa.jpg",
        400,
      ),
    ).toBeNull();
    expect(resizedImageUrl("https://i2.ytimg.com/vi/abc/hqdefault.jpg?x=/wp-content/uploads/", 240)).toBeNull();
    expect(resizedImageUrl("not a url", 400)).toBeNull();
  });

  it("rejects malformed SIDEARM image_path traversal attempts", () => {
    expect(
      resizedImageUrl("https://texaslonghorns.com/common/controls/image_handler.aspx?image_path=/images/../secret.jpg", 400),
    ).toBeNull();
    expect(
      resizedImageUrl("https://texaslonghorns.com/common/controls/image_handler.aspx?image_path=/other/foo.jpg", 400),
    ).toBeNull();
  });
});

describe("imageSources", () => {
  it("asks for 2x the display width and offers a srcset for medium images", () => {
    expect(imageSources(BON, 120)).toEqual({ src: `${BON_Q75}&w=240` });
    expect(imageSources(BON, 200)).toEqual({ src: `${BON_Q75}&w=400`, srcset: `${BON_Q75}&w=200 200w, ${BON_Q75}&w=400 400w` });
    expect(imageSources(BON, 480)).toEqual({ src: `${BON_Q75}&w=960`, srcset: `${BON_Q75}&w=480 480w, ${BON_Q75}&w=960 960w` });
    expect(imageSources("https://i2.ytimg.com/vi/abc/hqdefault.jpg", 480)).toEqual({
      src: "https://i2.ytimg.com/vi/abc/hqdefault.jpg",
    });
  });

  it("includes 960w and 1200w midpoints for large lead images (cssWidth >= 600)", () => {
    expect(imageSources(BON, 720)).toEqual({
      src: `${BON_Q75}&w=1440`,
      srcset: `${BON_Q75}&w=480 480w, ${BON_Q75}&w=720 720w, ${BON_Q75}&w=960 960w, ${BON_Q75}&w=1200 1200w, ${BON_Q75}&w=1440 1440w`,
    });
  });

  it("supports custom responsive widths (Quick 720/960/1200) and deduplicates snapped CDN widths", () => {
    expect(QUICK_IMAGE_SIZES).toBe("(min-width: 1024px) 480px, 100vw");
    expect(imageSources(BON, 1200, [720, 960, 1200])).toEqual({
      src: `${BON_Q75}&w=1200`,
      srcset: `${BON_Q75}&w=720 720w, ${BON_Q75}&w=960 960w, ${BON_Q75}&w=1200 1200w`,
    });
    // WMSports snaps both 720 and 960 to Akamai Image Manager's 960w AVIF tier (deduped).
    expect(imageSources(WMSPORTS, 1200, [720, 960, 1200])).toEqual({
      src: `${WMSPORTS}?w=1200`,
      srcset: `${WMSPORTS}?w=960 960w, ${WMSPORTS}?w=1200 1200w`,
    });
  });

  it("deduplicates srcset entries for fixed-preset CDNs like Simplecast and TEGNA", () => {
    // Simplecast maps 480/720/960/1200/1440 all to /300x300/, so srcset is omitted.
    expect(imageSources(SIMPLECAST, 720)).toEqual({
      src: SIMPLECAST.replace("/3000x3000/", "/300x300/"),
    });
    // Simplecast thumbnails distinguish 200x200 vs 300x300.
    expect(imageSources(SIMPLECAST, 200)).toEqual({
      src: SIMPLECAST.replace("/3000x3000/", "/300x300/"),
      srcset: `${SIMPLECAST.replace("/3000x3000/", "/200x200/")} 200w, ${SIMPLECAST.replace("/3000x3000/", "/300x300/")} 400w`,
    });
    // TEGNA thumbnails map both 200 and 400 to _360x203.jpg, omitting redundant srcset.
    expect(imageSources(TEGNA, 200)).toEqual({
      src: TEGNA.replace("_750x422.jpg", "_360x203.jpg"),
    });
    // TEGNA leads get the larger presets; 1200 and 1440 both map to 1920x1080 (deduped).
    expect(imageSources(TEGNA, 720)).toEqual({
      src: TEGNA.replace("_750x422.jpg", "_1920x1080.jpg"),
      srcset: `${TEGNA} 720w, ${TEGNA.replace("_750x422.jpg", "_1140x641.jpg")} 960w, ${TEGNA.replace("_750x422.jpg", "_1920x1080.jpg")} 1440w`,
    });
  });
});

describe("imageKey", () => {
  it("maps one picture at different sizes to one key", () => {
    expect(imageKey("https://www.KXAN.com/wp-content/uploads/a.jpg?w=900")).toBe(imageKey("https://www.kxan.com/wp-content/uploads/a.jpg?w=240"));
    expect(imageKey("https://x.com/uploads/a-1024x576.jpg")).toBe(imageKey("https://x.com/uploads/a.jpg"));
    expect(imageKey("https://media.kvue.com/assets/KVUE/images/abc/abc_1140x641.jpg")).toBe(
      imageKey("https://media.kvue.com/assets/KVUE/images/abc/abc_750x422.jpg"),
    );
    expect(imageKey(BON)).toBe("platform.burntorangenation.com/wp-content/uploads/sites/53/2026/12/a.jpg");
  });

  it("strips per-episode UUIDs on Simplecast so repeated show logos collapse to one key", () => {
    const ep1 =
      "https://image.simplecastcdn.com/images/657198a0-133d-430c-9d4c-15c713456500/4651e7df-7183-4661-a732-958353d5b08d/3000x3000/insidetexas_main_logo.png?aid=rss_feed";
    const ep2 =
      "https://image.simplecastcdn.com/images/657198a0-133d-430c-9d4c-15c713456500/101ba8fb-5733-4018-94f8-aa4117b1d0c8/3000x3000/insidetexas_main_logo.png?aid=rss_feed";
    const uniqueEp =
      "https://image.simplecastcdn.com/images/657198a0-133d-430c-9d4c-15c713456500/101ba8fb-5733-4018-94f8-aa4117b1d0c8/3000x3000/episode_42_cover.png?aid=rss_feed";
    expect(imageKey(ep1)).toBe(imageKey(ep2));
    expect(imageKey(ep1)).not.toBe(imageKey(uniqueEp));
  });

  it("strips per-episode numeric IDs on SecureNet Systems podcast artwork so repeated station logos collapse", () => {
    const ep1 = "https://cdnrf.securenetsystems.net/file_radio/stations_large/WLATX/podcasts/3293943/coverArt.jpg";
    const ep2 = "https://cdnrf.securenetsystems.net/file_radio/stations_large/WLATX/podcasts/3287784/coverArt.jpg";
    const otherStation = "https://cdnrf.securenetsystems.net/file_radio/stations_large/KUTX/podcasts/3287784/coverArt.jpg";
    const uniqueArt = "https://cdnrf.securenetsystems.net/file_radio/stations_large/WLATX/podcasts/3287784/guest-photo.jpg";
    expect(imageKey(ep1)).toBe(imageKey(ep2));
    expect(imageKey(ep1)).not.toBe(imageKey(otherStation));
    expect(imageKey(ep1)).not.toBe(imageKey(uniqueArt));
  });

  it("keeps parameters that pick a different picture", () => {
    expect(imageKey("https://img.example.com/i?id=1&w=100")).not.toBe(imageKey("https://img.example.com/i?id=2&w=100"));
  });
});

describe("withoutGenericImages", () => {
  const art = (id: string, url?: string) => ({ id, ...(url ? { image: { url } } : {}) });
  const LOGO = "https://www.kxan.com/wp-content/uploads/sites/40/2026/09/KXAN_Sports_Westlake_1920x1080.jpg";

  it("drops an image used by 3 or more distinct articles, at any size", () => {
    const articles = [art("1", `${LOGO}?w=900`), art("2", `${LOGO}?w=300`), art("3", LOGO), art("4", "https://x.com/own.jpg")];
    expect(genericImageKeys(articles)).toEqual(new Set([imageKey(LOGO)]));
    expect(withoutGenericImages(articles).map((a) => a.image?.url)).toEqual([undefined, undefined, undefined, "https://x.com/own.jpg"]);
  });

  it("drops repeated Simplecast show logos with different episode UUIDs while keeping unique art", () => {
    const base = "https://image.simplecastcdn.com/images/657198a0-133d-430c-9d4c-15c713456500";
    const articles = [
      art("1", `${base}/11111111-1111-1111-1111-111111111111/3000x3000/show_logo.png?aid=rss_feed`),
      art("2", `${base}/22222222-2222-2222-2222-222222222222/3000x3000/show_logo.png?aid=rss_feed`),
      art("3", `${base}/33333333-3333-3333-3333-333333333333/3000x3000/show_logo.png?aid=rss_feed`),
      art("4", `${base}/44444444-4444-4444-4444-444444444444/3000x3000/unique_ep.png?aid=rss_feed`),
    ];
    expect(withoutGenericImages(articles).map((a) => Boolean(a.image))).toEqual([false, false, false, true]);
  });

  it("keeps an image shared by only two articles, and counts each article once", () => {
    const articles = [art("1", LOGO), art("1", LOGO), art("2", LOGO)];
    expect(genericImageKeys(articles).size).toBe(0);
  });
});

describe("deniedImage", () => {
  it("matches a feed's deny patterns as substrings", () => {
    expect(deniedImage("https://www.kxan.com/wp-content/uploads/game-photo.jpg", ["/KXAN_Sports_"])).toBe(false);
    expect(deniedImage("https://www.kxan.com/wp-content/uploads/sites/40/KXAN_Sports_Westlake.jpg", ["/KXAN_Sports_"])).toBe(true);
    expect(deniedImage("https://texaslonghorns.com/images/logos/georgia.png", ["/logos/"])).toBe(true);
    expect(deniedImage("https://x.com/a.jpg", undefined)).toBe(false);
  });
});

describe("imageOrigin & preconnectOrigins", () => {
  it("extracts valid HTTP(S) origins and deduplicates up to limit", () => {
    expect(imageOrigin(MINUTE_MEDIA)).toBe("https://images2.minutemediacdn.com");
    expect(imageOrigin("data:image/png;base64,abc")).toBeUndefined();
    expect(imageOrigin("not a url")).toBeUndefined();
    expect(
      preconnectOrigins([undefined, MINUTE_MEDIA, MINUTE_MEDIA, CBS_AUSTIN, ON3], 2),
    ).toEqual(["https://images2.minutemediacdn.com", "https://cbsaustin.com"]);
  });
});
