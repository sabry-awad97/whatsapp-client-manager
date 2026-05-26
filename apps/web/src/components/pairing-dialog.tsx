/**
 * PairingDialog — WhatsApp account pairing UI.
 *
 * Two flows:
 *   1. QR scan  — wa-rs emits `whatsapp:pair:qr` automatically on connect.
 *                 The user opens WhatsApp → Linked Devices → Link a Device
 *                 and scans the QR.
 *   2. Pair code — user enters their phone number, we call
 *                 `wa_request_pair_code`, wa-rs emits `whatsapp:pair:code`
 *                 with an 8-char code the user types on their phone.
 *
 * The dialog is controlled (open/onOpenChange) so the parent decides when
 * to show it (e.g. when the account is not yet paired).
 */

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { usePairing } from "@/hooks/use-pairing";
import { cn } from "@/lib/utils";
import { useForm } from "@tanstack/react-form";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  QrCode,
  RefreshCw,
  Smartphone,
} from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import * as z from "zod";

// ---- QR canvas renderer --------------------------------------------------

interface QrCanvasProps {
  data: string;
  size?: number;
  className?: string;
}

function QrCanvas({ data, size = 240, className }: QrCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!canvasRef.current || !data) return;
    setError(false);
    QRCode.toCanvas(canvasRef.current, data, {
      width: size,
      margin: 2,
      color: {
        // Use CSS variables resolved at render time so the QR respects
        // the current theme (light/dark).
        dark: getComputedStyle(document.documentElement)
          .getPropertyValue("--foreground")
          .trim()
          ? "#000000"
          : "#000000",
        light: "#ffffff",
      },
      errorCorrectionLevel: "M",
    }).catch(() => setError(true));
  }, [data, size]);

  if (error) {
    return (
      <div
        className={cn(
          "flex items-center justify-center rounded-lg border border-destructive/30 bg-destructive/5 text-destructive text-sm",
          className,
        )}
        style={{ width: size, height: size }}
      >
        Failed to render QR
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      className={cn("rounded-lg", className)}
      style={{ width: size, height: size }}
    />
  );
}

// ---- Pair-code display ---------------------------------------------------

interface PairCodeDisplayProps {
  code: string;
}

function PairCodeDisplay({ code }: PairCodeDisplayProps) {
  // Split the 8-char code into two groups of 4 for readability.
  const left = code.slice(0, 4);
  const right = code.slice(4, 8);

  return (
    <div className="flex items-center justify-center gap-3 py-2">
      <CodeGroup chars={left} />
      <span className="text-2xl font-light text-muted-foreground select-none">
        –
      </span>
      <CodeGroup chars={right} />
    </div>
  );
}

function CodeGroup({ chars }: { chars: string }) {
  return (
    <div className="flex gap-1.5">
      {chars.split("").map((ch, i) => (
        <div
          key={i}
          className="flex h-12 w-10 items-center justify-center rounded-md border-2 border-border bg-muted text-xl font-bold tracking-widest font-mono select-all"
        >
          {ch}
        </div>
      ))}
    </div>
  );
}

// ---- Phone number form ---------------------------------------------------

const phoneSchema = z.object({
  phone: z
    .string()
    .min(7, "Enter a valid phone number")
    .regex(/^\+?[\d\s\-().]+$/, "Enter digits only"),
});

interface PhoneFormProps {
  onSubmit: (phone: string) => void;
  isPending: boolean;
}

function PhoneForm({ onSubmit, isPending }: PhoneFormProps) {
  const form = useForm({
    defaultValues: { phone: "" },
    validators: { onSubmit: phoneSchema },
    onSubmit: ({ value }) => onSubmit(value.phone.replace(/[\s\-().]/g, "")),
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="space-y-3"
    >
      <form.Field name="phone">
        {(field) => {
          const isInvalid =
            field.state.meta.isTouched && !field.state.meta.isValid;
          return (
            <div className="space-y-1.5">
              <label
                htmlFor={field.name}
                className="text-sm font-medium leading-none"
              >
                Phone number{" "}
                <span className="text-muted-foreground font-normal">
                  (with country code)
                </span>
              </label>
              <Input
                id={field.name}
                name={field.name}
                type="tel"
                placeholder="+1 555 000 0000"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                aria-invalid={isInvalid}
                disabled={isPending}
                autoComplete="tel"
              />
              {isInvalid && field.state.meta.errors.length > 0 && (
                <p className="text-xs text-destructive">
                  {String(field.state.meta.errors[0])}
                </p>
              )}
            </div>
          );
        }}
      </form.Field>

      <Button type="submit" className="w-full" disabled={isPending}>
        {isPending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Requesting code…
          </>
        ) : (
          <>
            <Smartphone className="h-4 w-4" />
            Send code to my phone
          </>
        )}
      </Button>
    </form>
  );
}

// ---- Tab button ----------------------------------------------------------

interface TabButtonProps {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}

function TabButton({ active, onClick, icon, label }: TabButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors",
        active
          ? "bg-background text-foreground shadow-sm"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {icon}
      {label}
    </button>
  );
}

// ---- Main dialog ---------------------------------------------------------

export interface PairingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The device ID to pair. Must be set before opening. */
  deviceId: number | null;
  /** Called after a successful pairing so the parent can close/navigate. */
  onSuccess?: () => void;
}

export function PairingDialog({
  open,
  onOpenChange,
  deviceId,
  onSuccess,
}: PairingDialogProps) {
  const [tab, setTab] = useState<"qr" | "code">("qr");
  const { phase, qrCode, pairCode, errorMessage, requestCode, reset } =
    usePairing(deviceId);

  // Auto-close and call onSuccess when pairing succeeds.
  useEffect(() => {
    if (phase === "success") {
      onSuccess?.();
      onOpenChange(false);
    }
  }, [phase, onSuccess, onOpenChange]);

  // Reset state when the dialog closes.
  function handleOpenChange(next: boolean) {
    if (!next) reset();
    onOpenChange(next);
  }

  const isWaitingQr = phase === "waiting_qr" && tab === "qr";
  const isWaitingCode = phase === "waiting_code" && tab === "code";
  const isRequestingCode = phase === "requesting_code";
  const isError = phase === "error";

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md" showCloseButton>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-success/15">
              <Smartphone className="h-4 w-4 text-success" />
            </div>
            Link WhatsApp Account
          </DialogTitle>
          <DialogDescription>
            Connect your WhatsApp account to start sending and receiving
            messages.
          </DialogDescription>
        </DialogHeader>

        {/* Tab switcher */}
        <div className="flex rounded-lg bg-muted p-1">
          <TabButton
            active={tab === "qr"}
            onClick={() => setTab("qr")}
            icon={<QrCode className="h-4 w-4" />}
            label="Scan QR"
          />
          <TabButton
            active={tab === "code"}
            onClick={() => setTab("code")}
            icon={<Smartphone className="h-4 w-4" />}
            label="Pair code"
          />
        </div>

        {/* Error banner */}
        {isError && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="flex-1">
              <p className="font-medium">Pairing failed</p>
              <p className="text-xs opacity-80">{errorMessage}</p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-destructive hover:text-destructive"
              onClick={reset}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </Button>
          </div>
        )}

        {/* QR tab */}
        {tab === "qr" && (
          <div className="flex flex-col items-center gap-4">
            {isWaitingQr && qrCode ? (
              <>
                <div className="rounded-xl border-2 border-border p-3 bg-white">
                  <QrCanvas data={qrCode} size={220} />
                </div>
                <Instructions>
                  <Step n={1}>Open WhatsApp on your phone</Step>
                  <Step n={2}>
                    Go to{" "}
                    <strong>Settings → Linked Devices → Link a Device</strong>
                  </Step>
                  <Step n={3}>Point your camera at the QR code above</Step>
                </Instructions>
              </>
            ) : (
              <div className="flex h-[260px] w-full flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-border text-muted-foreground">
                <Loader2 className="h-8 w-8 animate-spin opacity-40" />
                <p className="text-sm">Waiting for QR code…</p>
                <p className="text-xs opacity-60">
                  The QR code will appear once the connection is ready.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Pair code tab */}
        {tab === "code" && (
          <div className="space-y-4">
            {isWaitingCode && pairCode ? (
              <>
                <div className="rounded-xl border bg-muted/40 px-4 py-5">
                  <p className="mb-3 text-center text-xs font-medium text-muted-foreground uppercase tracking-wider">
                    Enter this code on your phone
                  </p>
                  <PairCodeDisplay code={pairCode} />
                </div>
                <Instructions>
                  <Step n={1}>Open WhatsApp on your phone</Step>
                  <Step n={2}>
                    Go to{" "}
                    <strong>
                      Settings → Linked Devices → Link with phone number
                    </strong>
                  </Step>
                  <Step n={3}>Type the code shown above</Step>
                </Instructions>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={reset}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Use a different number
                </Button>
              </>
            ) : (
              <PhoneForm onSubmit={requestCode} isPending={isRequestingCode} />
            )}
          </div>
        )}

        {/* Success state (brief flash before auto-close) */}
        {phase === "success" && (
          <div className="flex flex-col items-center gap-2 py-4 text-success">
            <CheckCircle2 className="h-10 w-10" />
            <p className="font-medium">Account linked successfully</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---- Small layout helpers ------------------------------------------------

function Instructions({ children }: { children: React.ReactNode }) {
  return (
    <ol className="w-full space-y-1.5 text-sm text-muted-foreground">
      {children}
    </ol>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-foreground mt-0.5">
        {n}
      </span>
      <span className="leading-snug">{children}</span>
    </li>
  );
}
