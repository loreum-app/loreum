import { afterEach, describe, expect, it, vi } from "vitest";
import { API_URL } from "./api";
import {
  formatBytes,
  imageSrc,
  isUploadedImageUrl,
  responsiveImage,
  sizedImageUrl,
  uploadImage,
} from "./images";

afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = "csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
});

describe("imageSrc", () => {
  it("builds the API URL of an uploaded image", () => {
    expect(imageSrc("cm1abc")).toBe(`${API_URL}/images/cm1abc`);
  });

  it("asks for a stored width when given one", () => {
    expect(imageSrc("cm1abc", 640)).toBe(`${API_URL}/images/cm1abc?w=640`);
  });

  it("recognises its own URLs and not external ones", () => {
    expect(isUploadedImageUrl(imageSrc("cm1abc"))).toBe(true);
    expect(isUploadedImageUrl("https://example.com/images/cm1abc")).toBe(false);
  });
});

describe("sizedImageUrl", () => {
  it("adds the width to an uploaded image URL the API returned", () => {
    expect(sizedImageUrl(`${API_URL}/images/cm1abc`, 160)).toBe(
      `${API_URL}/images/cm1abc?w=160`,
    );
  });

  it("replaces a width already in the URL", () => {
    expect(sizedImageUrl(`${API_URL}/images/cm1abc?w=1600`, 160)).toBe(
      `${API_URL}/images/cm1abc?w=160`,
    );
  });

  it("leaves an external URL untouched", () => {
    expect(sizedImageUrl("https://example.com/ahsoka.png?v=2", 160)).toBe(
      "https://example.com/ahsoka.png?v=2",
    );
  });
});

describe("responsiveImage", () => {
  it("offers every stored width to the browser, with the slot's width as the fallback", () => {
    expect(
      responsiveImage(
        `${API_URL}/images/cm1abc`,
        640,
        "(min-width: 768px) 16rem, 100vw",
      ),
    ).toEqual({
      src: `${API_URL}/images/cm1abc?w=640`,
      srcSet: [
        `${API_URL}/images/cm1abc?w=160 160w`,
        `${API_URL}/images/cm1abc?w=640 640w`,
        `${API_URL}/images/cm1abc?w=1600 1600w`,
      ].join(", "),
      sizes: "(min-width: 768px) 16rem, 100vw",
    });
  });

  it("gives an external URL as the only source", () => {
    expect(
      responsiveImage("https://example.com/ahsoka.png", 160, "40px"),
    ).toEqual({ src: "https://example.com/ahsoka.png" });
  });
});

describe("uploadImage", () => {
  it("posts the file as multipart with the CSRF token and returns the upload", async () => {
    document.cookie = "csrf_token=token-123";
    const uploaded = {
      id: "cm1abc",
      url: `${API_URL}/images/cm1abc`,
      width: 3,
      height: 2,
      contentType: "image/png",
      byteSize: 77,
    };
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(uploaded), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const file = new File([new Uint8Array([137, 80, 78, 71])], "a.png", {
      type: "image/png",
    });

    await expect(uploadImage("gallery-world", file)).resolves.toEqual(uploaded);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(`${API_URL}/projects/gallery-world/images`);
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    // The browser sets the multipart Content-Type with its boundary.
    expect(init.headers).toEqual({ "x-csrf-token": "token-123" });
    expect((init.body as FormData).get("file")).toBe(file);
  });

  it("refuses an unsupported file type without uploading", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const file = new File(["<svg/>"], "a.svg", { type: "image/svg+xml" });

    await expect(uploadImage("gallery-world", file)).rejects.toThrow(
      "Upload a PNG, JPEG, WebP, or GIF image.",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a file over 8 MB without uploading", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const file = new File([new Uint8Array(8 * 1024 * 1024 + 1)], "a.png", {
      type: "image/png",
    });

    await expect(uploadImage("gallery-world", file)).rejects.toThrow(
      "Images can be at most 8 MB.",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("formatBytes", () => {
  it.each([
    [0, "0 MB"],
    [77, "1 KB"],
    [20 * 1024, "20 KB"],
    [120 * 1024 ** 2, "120 MB"],
    [250 * 1024 ** 2, "250 MB"],
    [10 * 1024 ** 3, "10 GB"],
    [10.5 * 1024 ** 3, "10.5 GB"],
  ])("shows %d bytes as %s", (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });
});
