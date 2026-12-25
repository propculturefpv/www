/**
 * Web Serial, wrapped into the small transport `apply.mjs` wants.
 *
 * Browser only. Chrome and Edge have Web Serial; Safari and Firefox do not and
 * show no sign of adding it, so the page offers the download route to
 * everybody and the write button only to browsers that can.
 *
 * Betaflight's own web Configurator talks to a board exactly this way, which
 * is also the thing most likely to be holding the port: a board already open
 * in another tab opens fine here and then answers nothing.
 */

/** Whether this browser can talk to a flight controller at all. */
export function serialSupported() {
  return typeof navigator !== "undefined" && "serial" in navigator;
}

/**
 * Ask the pilot to pick their board, and open it.
 *
 * The baud rate is ignored by a flight controller's USB, which is a virtual
 * serial port rather than a real UART, but one has to be named.
 */
export async function openBoard() {
  if (!serialSupported()) {
    throw new Error("This browser cannot talk to a flight controller. Chrome or Edge can.");
  }
  const port = await navigator.serial.requestPort();
  await port.open({ baudRate: 115200 });
  return makeTransport(port);
}

/**
 * The transport: `write`, `read` with a timeout, and `close`.
 *
 * The read is deliberately a timeout rather than a promise that waits for
 * ever, because a board that has stopped answering is a thing that happens
 * and the page has to be able to say so.
 */
export function makeTransport(port) {
  const writer = port.writable.getWriter();
  const reader = port.readable.getReader();
  let closed = false;

  return {
    async write(bytes) {
      await writer.write(bytes);
    },

    async read(timeoutMs) {
      if (closed) return new Uint8Array(0);
      let timer;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      });
      try {
        const result = await Promise.race([reader.read(), timeout]);
        if (!result || result.done || !result.value) return new Uint8Array(0);
        return result.value;
      } finally {
        clearTimeout(timer);
      }
    },

    async close() {
      closed = true;
      // Let go of the locks before closing, or the close hangs.
      try {
        await reader.cancel();
      } catch {
        /* already gone */
      }
      try {
        reader.releaseLock();
        writer.releaseLock();
      } catch {
        /* already released */
      }
      try {
        await port.close();
      } catch {
        /* the board rebooting takes the port with it, which is expected */
      }
    },
  };
}
