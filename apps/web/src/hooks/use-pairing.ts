/**
 * Pairing hook — manages the full WhatsApp account pairing lifecycle.
 *
 * Listens to:
 *   whatsapp:pair:qr      → QR code string + timeout
 *   whatsapp:pair:code    → pair-code string + timeout
 *   whatsapp:pair:success → pairing succeeded
 *   whatsapp:pair:error   → pairing failed
 *
 * Exposes:
 *   - `qrCode`        raw QR data string (render with qrcode lib)
 *   - `pairCode`      8-char Crockford-Base32 code
 *   - `timeoutSecs`   seconds until the current code/QR expires
 *   - `phase`         "idle" | "waiting_qr" | "waiting_code" | "success" | "error"
 *   - `errorMessage`  set when phase === "error"
 *   - `requestCode`   call with a phone number to start pair-code flow
 *   - `reset`         clear state back to idle
 */

import * as wa from "@/lib/whatsapp/client";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useReducer } from "react";
import { clientKeys } from "./use-clients";
import { waStateKeys } from "./use-whatsapp-state";

// ---- State machine -------------------------------------------------------

export type PairingPhase =
  | "idle"
  | "waiting_qr"
  | "waiting_code"
  | "requesting_code"
  | "success"
  | "error";

export interface PairingState {
  phase: PairingPhase;
  qrCode: string | null;
  pairCode: string | null;
  timeoutSecs: number | null;
  errorMessage: string | null;
}

type PairingAction =
  | { type: "QR_RECEIVED"; code: string; timeoutSecs: number }
  | { type: "PAIR_CODE_RECEIVED"; code: string; timeoutSecs: number }
  | { type: "REQUESTING_CODE" }
  | { type: "SUCCESS" }
  | { type: "ERROR"; message: string }
  | { type: "RESET" };

const initialState: PairingState = {
  phase: "idle",
  qrCode: null,
  pairCode: null,
  timeoutSecs: null,
  errorMessage: null,
};

function reducer(state: PairingState, action: PairingAction): PairingState {
  switch (action.type) {
    case "QR_RECEIVED":
      return {
        ...state,
        phase: "waiting_qr",
        qrCode: action.code,
        pairCode: null,
        timeoutSecs: action.timeoutSecs,
        errorMessage: null,
      };
    case "PAIR_CODE_RECEIVED":
      return {
        ...state,
        phase: "waiting_code",
        pairCode: action.code,
        qrCode: null,
        timeoutSecs: action.timeoutSecs,
        errorMessage: null,
      };
    case "REQUESTING_CODE":
      return { ...state, phase: "requesting_code", errorMessage: null };
    case "SUCCESS":
      return { ...initialState, phase: "success" };
    case "ERROR":
      return {
        ...state,
        phase: "error",
        errorMessage: action.message,
      };
    case "RESET":
      return initialState;
    default:
      return state;
  }
}

// ---- Hook ----------------------------------------------------------------

export function usePairing() {
  const queryClient = useQueryClient();
  const [state, dispatch] = useReducer(reducer, initialState);

  // Subscribe to all pairing events for the lifetime of the hook.
  useEffect(() => {
    const unlisteners: Array<() => void> = [];

    wa.onQrCode((e) => {
      dispatch({
        type: "QR_RECEIVED",
        code: e.code,
        timeoutSecs: e.timeoutSecs,
      });
    }).then((fn) => unlisteners.push(fn));

    wa.onPairCode((e) => {
      dispatch({
        type: "PAIR_CODE_RECEIVED",
        code: e.code,
        timeoutSecs: e.timeoutSecs,
      });
    }).then((fn) => unlisteners.push(fn));

    wa.onPairSuccess(() => {
      dispatch({ type: "SUCCESS" });
      // Refresh the client list and WA status so the dashboard updates.
      queryClient.invalidateQueries({ queryKey: waStateKeys.status() });
      queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
    }).then((fn) => unlisteners.push(fn));

    wa.onPairError((e) => {
      const msg =
        (e as any).reason ??
        (e as any).message ??
        "Pairing failed. Please try again.";
      dispatch({ type: "ERROR", message: String(msg) });
    }).then((fn) => unlisteners.push(fn));

    return () => unlisteners.forEach((fn) => fn());
  }, [queryClient]);

  // No countdown needed — the QR/code expires on the server side and
  // wa-rs will emit a new whatsapp:pair:qr event automatically.

  /**
   * Request a pair code for the given phone number.
   * The `whatsapp:pair:code` event will fire with the code once ready.
   */
  const requestCode = useCallback(async (phoneNumber: string) => {
    dispatch({ type: "REQUESTING_CODE" });
    try {
      await wa.requestPairCode(phoneNumber);
      // The code itself arrives via the whatsapp:pair:code event.
    } catch (err: any) {
      dispatch({
        type: "ERROR",
        message: err?.message ?? "Failed to request pair code.",
      });
    }
  }, []);

  const reset = useCallback(() => dispatch({ type: "RESET" }), []);

  return { ...state, requestCode, reset };
}
