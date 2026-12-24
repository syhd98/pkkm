import { describe, expect, it } from "vitest";
import {
  CHUNK_SIZE,
  buildDriveDownloadUrl,
  buildDrivePreviewUrl,
  buildDriveViewUrl,
  createEvidenceUploadLock,
  isValidDriveFileId,
  setModalLockedState,
  sliceFileChunks,
} from "../public/js/evidence-manager.js";

const ALIGN_256K = 256 * 1024;
const MIB = 1024 * 1024;

describe("evidence-manager chunk slicer", () => {
  it("uses an exact 4 MiB, 256 KiB-aligned default CHUNK_SIZE", () => {
    expect(CHUNK_SIZE).toBe(4 * MIB);
    expect(CHUNK_SIZE % ALIGN_256K).toBe(0);
  });

  it("returns an empty array for a 0-byte file", () => {
    expect(sliceFileChunks(0)).toEqual([]);
  });

  it("handles a 1-byte file with inclusive end range", () => {
    expect(sliceFileChunks(1)).toEqual([
      {
        start: 0,
        end: 0,
        size: 1,
        contentRange: "bytes 0-0/1",
      },
    ]);
  });

  it("handles an exact 4 MiB file as a single aligned chunk", () => {
    const total = 4 * MIB;
    expect(sliceFileChunks(total)).toEqual([
      {
        start: 0,
        end: total - 1,
        size: total,
        contentRange: `bytes 0-${total - 1}/${total}`,
      },
    ]);
  });

  it("splits a 4 MiB + 1 byte file into a 4 MiB chunk and a 1-byte trailing chunk", () => {
    const total = 4 * MIB + 1;
    const chunks = sliceFileChunks(total);
    expect(chunks).toEqual([
      {
        start: 0,
        end: 4 * MIB - 1,
        size: 4 * MIB,
        contentRange: `bytes 0-${4 * MIB - 1}/${total}`,
      },
      {
        start: 4 * MIB,
        end: 4 * MIB,
        size: 1,
        contentRange: `bytes ${4 * MIB}-${4 * MIB}/${total}`,
      },
    ]);
  });

  it("splits a 10 MiB file into 4 MiB + 4 MiB + 2 MiB contiguous aligned ranges", () => {
    const total = 10 * MIB;
    const chunks = sliceFileChunks(total);
    expect(chunks).toHaveLength(3);
    expect(chunks).toEqual([
      {
        start: 0,
        end: 4 * MIB - 1,
        size: 4 * MIB,
        contentRange: `bytes 0-${4 * MIB - 1}/${total}`,
      },
      {
        start: 4 * MIB,
        end: 8 * MIB - 1,
        size: 4 * MIB,
        contentRange: `bytes ${4 * MIB}-${8 * MIB - 1}/${total}`,
      },
      {
        start: 8 * MIB,
        end: 10 * MIB - 1,
        size: 2 * MIB,
        contentRange: `bytes ${8 * MIB}-${10 * MIB - 1}/${total}`,
      },
    ]);
    for (let i = 0; i < chunks.length - 1; i += 1) {
      expect(chunks[i].size % ALIGN_256K).toBe(0);
      expect(chunks[i + 1].start).toBe(chunks[i].end + 1);
    }
    expect(chunks.reduce((sum, c) => sum + c.size, 0)).toBe(total);
  });

  it("supports a custom 256 KiB-aligned chunkSize", () => {
    const chunks = sliceFileChunks(ALIGN_256K * 2 + 100, ALIGN_256K);
    expect(chunks).toHaveLength(3);
    expect(chunks[0].contentRange).toBe(`bytes 0-${ALIGN_256K - 1}/${ALIGN_256K * 2 + 100}`);
    expect(chunks[1].contentRange).toBe(
      `bytes ${ALIGN_256K}-${ALIGN_256K * 2 - 1}/${ALIGN_256K * 2 + 100}`
    );
    expect(chunks[2].contentRange).toBe(
      `bytes ${ALIGN_256K * 2}-${ALIGN_256K * 2 + 99}/${ALIGN_256K * 2 + 100}`
    );
  });

  it("rejects invalid totalSize or non-positive / unaligned chunkSize", () => {
    expect(() => sliceFileChunks(-1)).toThrow(RangeError);
    expect(() => sliceFileChunks(1.5)).toThrow(RangeError);
    expect(() => sliceFileChunks(Number.NaN)).toThrow(RangeError);
    expect(() => sliceFileChunks(100, 0)).toThrow(RangeError);
    expect(() => sliceFileChunks(100, -1024)).toThrow(RangeError);
    expect(() => sliceFileChunks(1024 * 1024, 1000)).toThrow(RangeError);
  });
});

describe("evidence-manager Google Drive ID validation and URL builders", () => {
  const validId = "1AbC_dEf-0123456789xyz";
  const invalidIds = [
    "",
    "   ",
    "../x",
    "a b",
    'a"b',
    "a'b",
    "<script>",
    "id/with/slash",
    "id?export=download",
    "id#fragment",
    "id\nnewline",
    null,
    undefined,
    12345,
  ];

  it("validates driveFileId strictly with /^[a-zA-Z0-9_-]+$/", () => {
    expect(isValidDriveFileId(validId)).toBe(true);
    expect(isValidDriveFileId("a")).toBe(true);
    for (const bad of invalidIds) {
      expect(isValidDriveFileId(bad)).toBe(false);
    }
  });

  it("builds exact preview, view, and download URLs for valid IDs", () => {
    expect(buildDrivePreviewUrl(validId)).toBe(
      `https://drive.google.com/file/d/${validId}/preview`
    );
    expect(buildDriveViewUrl(validId)).toBe(
      `https://drive.google.com/file/d/${validId}/view`
    );
    expect(buildDriveDownloadUrl(validId)).toBe(
      `https://drive.google.com/uc?export=download&id=${validId}`
    );
  });

  it("throws for invalid driveFileId values across all URL builders", () => {
    for (const bad of invalidIds) {
      expect(() => buildDrivePreviewUrl(bad)).toThrow();
      expect(() => buildDriveViewUrl(bad)).toThrow();
      expect(() => buildDriveDownloadUrl(bad)).toThrow();
    }
  });
});

describe("evidence-manager upload concurrency lock and modal close guard", () => {
  it("prevents concurrent acquire and blocks closing the locked modal", () => {
    const lock = createEvidenceUploadLock();
    expect(lock.isLocked()).toBe(false);
    expect(lock.getActiveModalId()).toBeNull();
    expect(lock.canOpenModal()).toBe(true);
    expect(lock.canCloseModal("evidence-upload-modal")).toBe(true);

    expect(lock.acquire("evidence-upload-modal")).toBe(true);
    expect(lock.isLocked()).toBe(true);
    expect(lock.getActiveModalId()).toBe("evidence-upload-modal");
    expect(lock.isModalLocked("evidence-upload-modal")).toBe(true);
    expect(lock.isModalLocked("evidence-update-modal")).toBe(false);
    expect(lock.canOpenModal()).toBe(false);
    expect(lock.canCloseModal("evidence-upload-modal")).toBe(false);

    // Concurrent upload or replace attempt must be rejected while locked
    expect(lock.acquire("evidence-upload-modal")).toBe(false);
    expect(lock.acquire("evidence-update-modal")).toBe(false);
    expect(lock.getActiveModalId()).toBe("evidence-upload-modal");

    // Wrong modalId cannot release another modal's lock
    expect(lock.release("evidence-update-modal")).toBe(false);
    expect(lock.isLocked()).toBe(true);

    // Matching modalId releases cleanly
    expect(lock.release("evidence-upload-modal")).toBe(true);
    expect(lock.isLocked()).toBe(false);
    expect(lock.getActiveModalId()).toBeNull();
    expect(lock.canOpenModal()).toBe(true);
    expect(lock.canCloseModal("evidence-upload-modal")).toBe(true);

    // Re-acquiring for update-replace works once released
    expect(lock.acquire("evidence-update-modal")).toBe(true);
    expect(lock.canCloseModal("evidence-update-modal")).toBe(false);
    expect(lock.canOpenModal()).toBe(false);
    expect(lock.release("evidence-update-modal")).toBe(true);
  });

  it("blocks modal close when modalEl.dataset.locked === '1' and toggles close buttons", () => {
    const lock = createEvidenceUploadLock();
    const closeBtns = [{ disabled: false }, { disabled: false }];
    const fakeModal = {
      dataset: {},
      querySelectorAll(selector) {
        return selector === "[data-ev-modal-close]" ? closeBtns : [];
      },
    };

    expect(lock.canCloseModal("evidence-upload-modal", fakeModal)).toBe(true);

    setModalLockedState(fakeModal, true);
    expect(fakeModal.dataset.locked).toBe("1");
    expect(closeBtns.every((btn) => btn.disabled === true)).toBe(true);
    expect(lock.canCloseModal("evidence-upload-modal", fakeModal)).toBe(false);

    setModalLockedState(fakeModal, false);
    expect(fakeModal.dataset.locked).toBeUndefined();
    expect(closeBtns.every((btn) => btn.disabled === false)).toBe(true);
    expect(lock.canCloseModal("evidence-upload-modal", fakeModal)).toBe(true);
  });

  it("rejects empty or non-string modalId on acquire", () => {
    const lock = createEvidenceUploadLock();
    expect(() => lock.acquire("")).toThrow();
    expect(() => lock.acquire(null)).toThrow();
    expect(() => lock.acquire(123)).toThrow();
  });
});
