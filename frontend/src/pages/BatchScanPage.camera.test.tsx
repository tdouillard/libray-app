import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/I18nContext";
import { BatchScanPage } from "./BatchScanPage";

// This file runs the real camera hook (the page's other test mocks it): what is asked of the camera, and what is released.
const mocks = vi.hoisted(() => ({
  getUserMedia: vi.fn(),
  readDevice: vi.fn(),
}));

vi.mock("barcode-detector/ponyfill", () => ({
  prepareZXingModule: vi.fn(),
  BarcodeDetector: class {
    detect() {
      return Promise.resolve([]);
    }
  },
}));
vi.mock("../services/shelfDeviceReader", () => ({ prepareShelfReader: vi.fn(), readShelfOnDevice: mocks.readDevice }));
vi.mock("../hooks/useLibraryData", () => ({ useLibraryData: () => ({ books: [], addBooks: vi.fn() }) }));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ isAdmin: false, user: undefined }) }));

function renderPage() {
  return render(
    <MemoryRouter>
      <I18nProvider>
        <BatchScanPage />
      </I18nProvider>
    </MemoryRouter>
  );
}

const choosePhoto = (name: string) => {
  fireEvent.change(screen.getByTestId("shelf-file-input"), {
    target: { files: [new File(["x"], name, { type: "image/jpeg" })] },
  });
};

describe("BatchScanPage camera (the real scanner)", () => {
  let stop: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    stop = vi.fn();
    const track = { stop, applyConstraints: vi.fn().mockResolvedValue(undefined), getCapabilities: () => ({}) };
    mocks.getUserMedia.mockImplementation(async () => ({ getTracks: () => [track], getVideoTracks: () => [track] }));

    // jsdom is not a secure context by default; pretend we are on https/localhost.
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: mocks.getUserMedia } });
    // jsdom never loads video data: pretend a frame is available.
    Object.defineProperty(HTMLVideoElement.prototype, "readyState", { configurable: true, get: () => 4 });
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, get: () => 1280 });
  });

  it("starts the camera with the page, and releases it when the user turns it off", async () => {
    renderPage();
    await waitFor(() => expect(mocks.getUserMedia).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByRole("button", { name: "Turn camera off" }));

    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    expect(document.querySelector("video")?.srcObject).toBeNull();
  });

  it("asks the camera for nothing while it is off, and asks again when it is turned on", async () => {
    renderPage();
    await waitFor(() => expect(mocks.getUserMedia).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole("button", { name: "Turn camera off" }));
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));

    // Other things happening on the page (the typed-ISBN field opens) do not start the camera.
    await userEvent.click(screen.getByRole("button", { name: /Type ISBN/ }));
    expect(mocks.getUserMedia).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getAllByRole("button", { name: "Turn camera on" })[0]);
    await waitFor(() => expect(mocks.getUserMedia).toHaveBeenCalledTimes(2));
  });

  it("releases the camera when shelf photos are taken, and does not start it again once they are read", async () => {
    let finish!: () => void;
    mocks.readDevice.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    renderPage();
    await waitFor(() => expect(mocks.getUserMedia).toHaveBeenCalledTimes(1));

    choosePhoto("shelf.jpg");
    await waitFor(() => expect(mocks.readDevice).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));

    await act(async () => finish());
    await waitFor(() => expect(screen.queryByRole("button", { name: /Stop/ })).toBeNull());
    expect(mocks.getUserMedia).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Camera off")).toBeInTheDocument();
  });
});
