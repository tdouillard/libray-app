import { photoToCanvas, uprightPhoto } from "./image";

const photo = new Blob(["photo"], { type: "image/jpeg" });
const drawImage = vi.fn();
const revoke = vi.fn();

/** Safari before the "from-image" option: a TypeError whose message is "Type error". */
const oldSafari = () => vi.fn((_: unknown, options?: unknown) => (options ? Promise.reject(new TypeError("Type error")) : Promise.resolve({ close: vi.fn() })));

beforeEach(() => {
  vi.stubGlobal("ImageData", class {});
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 400;
      naturalHeight = 200;
      onload?: () => void;
      set src(_: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
  );
  URL.createObjectURL = vi.fn(() => "blob:photo");
  URL.revokeObjectURL = revoke;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ translate: vi.fn(), rotate: vi.fn(), drawImage } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob(["upright"], { type: "image/jpeg" })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  drawImage.mockReset();
  revoke.mockReset();
});

describe("photos on an older Safari", () => {
  it("decodes with an <img> when createImageBitmap refuses the option", async () => {
    vi.stubGlobal("createImageBitmap", oldSafari());
    const canvas = await photoToCanvas(photo, 100);
    expect([canvas.width, canvas.height]).toEqual([100, 50]);
    expect(drawImage).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledWith("blob:photo");
  });

  it("gives the worker a photo that is already upright", async () => {
    vi.stubGlobal("createImageBitmap", oldSafari());
    expect(await uprightPhoto(photo, 4096)).not.toBe(photo);
  });
});

describe("photos on other browsers", () => {
  it("leaves the photo of the worker as it is", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue({ close: vi.fn() }));
    expect(await uprightPhoto(photo, 4096)).toBe(photo);
  });

  it("passes on the error of a file that is not a picture", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new DOMException("bad", "InvalidStateError")));
    await expect(photoToCanvas(photo, 100)).rejects.toThrow("bad");
  });
});
