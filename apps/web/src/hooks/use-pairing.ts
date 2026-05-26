/**
 * Pairing hook — manages the pairing lifecycle for one account.
 *
 * Takes a `deviceId` so the dialog can be opened for any account in the
 * multi-account list. Pass `deviceId: null` when no account is selected
 * (the hook is a no-op in that case).
 */

import * as wa from "@/lib/whatsapp/client";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useReducer } from "react";
import { clientKeys } from "./use-clients";
import { waKeys } from "./use-whatsapp-state";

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
      return { ...state, phase: "error", errorMessage: action.message };
    case "RESET":
      return initialState;
    default:
      return state;
  }
}

// ---- Hook ----------------------------------------------------------------

export function usePairing(deviceId: number | null) {
  const queryClient = useQueryClient();
  const [state, dispatch] = useReducer(reducer, initialState);

  useEffect(() => {
    if (deviceId === null) return;

    const unlisteners: Array<() => void> = [];

    wa.onQrCode(deviceId, (e) => {
      dispatch({
        type: "QR_RECEIVED",
        code: e.code,
        timeoutSecs: e.timeoutSecs,
      });
    }).then((fn) => unlisteners.push(fn));

    wa.onPairCode(deviceId, (e) => {
      dispatch({
        type: "PAIR_CODE_RECEIVED",
        code: e.code,
        timeoutSecs: e.timeoutSecs,
      });
    }).then((fn) => unlisteners.push(fn));

    wa.onPairSuccess(deviceId, () => {
      dispatch({ type: "SUCCESS" });
      queryClient.invalidateQueries({ queryKey: waKeys.accounts });
      queryClient.invalidateQueries({ queryKey: waKeys.status(deviceId) });
      queryClient.invalidateQueries({ queryKey: clientKeys.lists() });
    }).then((fn) => unlisteners.push(fn));

    wa.onPairError(deviceId, (e) => {
      const msg =
        (e as any).reason ??
        (e as any).message ??
        "Pairing failed. Please try again.";
      dispatch({ type: "ERROR", message: String(msg) });
    }).then((fn) => unlisteners.push(fn));

    return () => unlisteners.forEach((fn) => fn());
  }, [deviceId, queryClient]);

  const requestCode = useCallback(
    async (phoneNumber: string) => {
      if (deviceId === null) return;
      dispatch({ type: "REQUESTING_CODE" });
      try {
        await wa.requestPairCode(deviceId, phoneNumber);
      } catch (err: any) {
        dispatch({
          type: "ERROR",
          message: err?.message ?? "Failed to request pair code.",
        });
      }
    },
    [deviceId],
  );

  const reset = useCallback(() => dispatch({ type: "RESET" }), []);

  return { ...state, requestCode, reset };
}
