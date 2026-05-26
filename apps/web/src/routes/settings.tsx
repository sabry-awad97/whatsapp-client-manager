import { ErrorBoundary } from "@/components/error-boundary";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { getDbPath, getRegistryPath } from "@/lib/whatsapp/client";
import { cn } from "@/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Check,
  Copy,
  Database,
  ExternalLink,
  FileText,
  FolderOpen,
  Settings as SettingsIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { open as openPath } from "@tauri-apps/plugin-shell";

export const Route = createFileRoute("/settings")({
  component: () => (
    <ErrorBoundary>
      <SettingsPage />
    </ErrorBoundary>
  ),
});

// ============================================================================
// TYPES
// ============================================================================

interface PathInfo {
  dbPath: string;
  registryPath: string;
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

function SettingsPage() {
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  // Fetch paths
  const {
    data: paths,
    isLoading,
    isError,
  } = useQuery<PathInfo>({
    queryKey: ["settings", "paths"],
    queryFn: async () => {
      const [dbPath, registryPath] = await Promise.all([
        getDbPath(),
        getRegistryPath(),
      ]);
      return { dbPath, registryPath };
    },
    staleTime: Infinity, // Paths don't change during runtime
  });

  // Copy to clipboard handler
  const handleCopy = async (path: string, label: string) => {
    try {
      await navigator.clipboard.writeText(path);
      setCopiedPath(path);
      toast.success("Copied to clipboard", {
        description: `${label} path copied successfully.`,
      });
      setTimeout(() => setCopiedPath(null), 2000);
    } catch (error) {
      toast.error("Failed to copy", {
        description: "Could not copy path to clipboard.",
      });
    }
  };

  // Open in file explorer handler
  const handleOpenInExplorer = async (path: string, label: string) => {
    try {
      // Extract directory from file path
      const directory = path.substring(
        0,
        path.lastIndexOf("\\") || path.lastIndexOf("/"),
      );
      await openPath(directory);
      toast.success("Opened in explorer", {
        description: `${label} location opened.`,
      });
    } catch (error) {
      toast.error("Failed to open", {
        description: "Could not open file location.",
      });
    }
  };

  if (isLoading) {
    return <SettingsPageSkeleton />;
  }

  if (isError || !paths) {
    return (
      <div className="p-4">
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <SettingsIcon className="h-16 w-16 text-muted-foreground/50 mb-4" />
            <h3 className="text-lg font-semibold mb-2">
              Failed to load settings
            </h3>
            <p className="text-sm text-muted-foreground">
              Could not retrieve configuration paths.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-0">
      {/* Header */}
      <div className="border-b bg-gradient-to-r from-background to-muted/20">
        <div className="flex items-center justify-between p-4">
          <div className="space-y-1">
            <div className="flex items-center gap-3">
              <SettingsIcon className="h-6 w-6 text-muted-foreground" />
              <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
            </div>
            <p className="text-sm text-muted-foreground">
              Configure your WhatsApp Client Manager
            </p>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="p-6 space-y-6">
        {/* Storage Paths Section */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FolderOpen className="h-5 w-5" />
              Storage Paths
            </CardTitle>
            <CardDescription>
              Location of database and account registry files. These paths are
              configured at application startup.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* Database Path */}
            <PathDisplay
              icon={Database}
              label="Database Path"
              description="SQLite database storing all WhatsApp data"
              path={paths.dbPath}
              isCopied={copiedPath === paths.dbPath}
              onCopy={() => handleCopy(paths.dbPath, "Database")}
              onOpen={() => handleOpenInExplorer(paths.dbPath, "Database")}
              platformHints={{
                windows:
                  "C:\\Users\\<username>\\AppData\\Local\\<app>\\whatsapp.db",
                macos: "~/Library/Application Support/<app>/whatsapp.db",
                linux: "~/.local/share/<app>/whatsapp.db",
              }}
            />

            {/* Registry Path */}
            <PathDisplay
              icon={FileText}
              label="Account Registry Path"
              description="JSON file containing account configurations"
              path={paths.registryPath}
              isCopied={copiedPath === paths.registryPath}
              onCopy={() => handleCopy(paths.registryPath, "Registry")}
              onOpen={() =>
                handleOpenInExplorer(paths.registryPath, "Registry")
              }
              platformHints={{
                windows:
                  "C:\\Users\\<username>\\AppData\\Local\\<app>\\accounts.json",
                macos: "~/Library/Application Support/<app>/accounts.json",
                linux: "~/.local/share/<app>/accounts.json",
              }}
            />
          </CardContent>
        </Card>

        {/* Info Card */}
        <Card className="border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/20">
          <CardContent className="pt-6">
            <div className="flex gap-3">
              <div className="flex-shrink-0">
                <div className="h-8 w-8 rounded-full bg-blue-100 dark:bg-blue-900/50 flex items-center justify-center">
                  <SettingsIcon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                </div>
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-blue-900 dark:text-blue-100">
                  Custom Path Configuration
                </p>
                <p className="text-sm text-blue-700 dark:text-blue-300">
                  To use custom storage paths, configure them when initializing
                  the WhatsApp plugin in your Tauri application. The paths shown
                  above are the currently active locations.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ============================================================================
// SUB-COMPONENTS
// ============================================================================

interface PathDisplayProps {
  icon: typeof Database;
  label: string;
  description: string;
  path: string;
  isCopied: boolean;
  onCopy: () => void;
  onOpen: () => void;
  platformHints: {
    windows: string;
    macos: string;
    linux: string;
  };
}

function PathDisplay({
  icon: Icon,
  label,
  description,
  path,
  isCopied,
  onCopy,
  onOpen,
  platformHints,
}: PathDisplayProps) {
  const [showHints, setShowHints] = useState(false);

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3">
        <div className="flex-shrink-0 mt-1">
          <div className="h-10 w-10 rounded-lg bg-muted flex items-center justify-center">
            <Icon className="h-5 w-5 text-muted-foreground" />
          </div>
        </div>
        <div className="flex-1 min-w-0">
          <Label className="text-base font-semibold">{label}</Label>
          <p className="text-sm text-muted-foreground mt-1">{description}</p>
        </div>
      </div>

      {/* Path Display */}
      <div className="flex items-center gap-2">
        <div className="flex-1 min-w-0">
          <div className="relative">
            <code className="block w-full px-3 py-2.5 text-sm bg-muted/50 border rounded-lg font-mono overflow-x-auto whitespace-nowrap">
              {path}
            </code>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            onClick={onCopy}
            className={cn(
              "transition-colors",
              isCopied &&
                "bg-green-50 dark:bg-green-950 border-green-200 dark:border-green-800",
            )}
            title="Copy to clipboard"
          >
            {isCopied ? (
              <Check className="h-4 w-4 text-green-600 dark:text-green-400" />
            ) : (
              <Copy className="h-4 w-4" />
            )}
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={onOpen}
            title="Open in file explorer"
          >
            <ExternalLink className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Platform Hints Toggle */}
      <div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setShowHints(!showHints)}
          className="text-xs text-muted-foreground hover:text-foreground"
        >
          {showHints ? "Hide" : "Show"} default paths by platform
        </Button>
        {showHints && (
          <div className="mt-2 space-y-2 pl-4 border-l-2 border-muted">
            <PlatformHint platform="Windows" path={platformHints.windows} />
            <PlatformHint platform="macOS" path={platformHints.macos} />
            <PlatformHint platform="Linux" path={platformHints.linux} />
          </div>
        )}
      </div>
    </div>
  );
}

interface PlatformHintProps {
  platform: string;
  path: string;
}

function PlatformHint({ platform, path }: PlatformHintProps) {
  return (
    <div className="text-xs">
      <span className="font-semibold text-muted-foreground">{platform}:</span>
      <code className="ml-2 text-muted-foreground/80">{path}</code>
    </div>
  );
}

// ============================================================================
// LOADING SKELETON
// ============================================================================

function SettingsPageSkeleton() {
  return (
    <div className="flex flex-col gap-0">
      {/* Header Skeleton */}
      <div className="border-b p-4">
        <Skeleton className="h-8 w-48 mb-2" />
        <Skeleton className="h-4 w-96" />
      </div>

      {/* Content Skeleton */}
      <div className="p-6 space-y-6">
        <Card>
          <CardHeader>
            <Skeleton className="h-6 w-40 mb-2" />
            <Skeleton className="h-4 w-full max-w-md" />
          </CardHeader>
          <CardContent className="space-y-6">
            {Array.from({ length: 2 }).map((_, i) => (
              <div key={i} className="space-y-3">
                <div className="flex items-start gap-3">
                  <Skeleton className="h-10 w-10 rounded-lg" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-5 w-32" />
                    <Skeleton className="h-4 w-64" />
                  </div>
                </div>
                <Skeleton className="h-10 w-full" />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
