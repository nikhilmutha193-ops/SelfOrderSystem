import { Crosshair, ExternalLink, LocateFixed, MapPin } from "lucide-react";
import { useState } from "react";

import { extractErrorMessage } from "../../../shared/api/client";
import { Alert, Button, Card, CardHeader, ErrorText, Field, Input, Skeleton, Switch } from "../../../shared/ui/ui";
import type { QrLocationSettings } from "../api";
import { confirmDialog } from "../../../shared/ui/confirm";
import { distanceMeters, formatDistance, positionErrorText, readBestPosition } from "../geo";
import { useQrLocation, useSaveQrLocation } from "../queries";

/** Owner's card on the Tables page: QR sign-in only from near the restaurant. */
export function QrLocationCard({ canEdit }: { canEdit: boolean }) {
  const query = useQrLocation();
  if (query.error) {
    return (
      <Card>
        <ErrorText>{extractErrorMessage(query.error)}</ErrorText>
      </Card>
    );
  }
  if (!query.data) return <Skeleton className="h-48 rounded-xl" />;
  // Keyed by the saved values, so the form starts again from what is saved after each save.
  const d = query.data;
  return <QrLocationForm key={`${d.enabled}-${d.lat}-${d.lng}-${d.radiusMeters}`} saved={d} canEdit={canEdit} />;
}

function QrLocationForm({ saved, canEdit }: { saved: QrLocationSettings; canEdit: boolean }) {
  const save = useSaveQrLocation();
  const [lat, setLat] = useState(saved.lat == null ? "" : String(saved.lat));
  const [lng, setLng] = useState(saved.lng == null ? "" : String(saved.lng));
  const [radius, setRadius] = useState(String(saved.radiusMeters));
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // How precise the reading behind the typed coordinates is: from this device, or what was saved (null when typed).
  const [accuracy, setAccuracy] = useState<number | null>(saved.accuracyMeters ?? null);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ distance: number; accuracy: number; allowed: boolean } | null>(null);

  const latN = Number(lat);
  const lngN = Number(lng);
  const placeOk = lat.trim() !== "" && lng.trim() !== "" && Math.abs(latN) <= 90 && Math.abs(lngN) <= 180;
  const radiusN = Number(radius);
  const radiusOk = Number.isInteger(radiusN) && radiusN >= saved.limits.min && radiusN <= saved.limits.max;
  const changed =
    placeOk && radiusOk && (latN !== saved.lat || lngN !== saved.lng || radiusN !== saved.radiusMeters);
  const insecure = typeof window !== "undefined" && !window.isSecureContext;

  async function useHere() {
    setError(null);
    setNotice(null);
    setLocating(true);
    try {
      const pos = await readBestPosition({ goodEnoughMeters: 20, maxWaitMs: 15_000 });
      setLat(pos.lat.toFixed(6));
      setLng(pos.lng.toFixed(6));
      setAccuracy(pos.accuracy);
      setNotice(`Location read (accurate to about ${formatDistance(pos.accuracy)}). Press Save location to keep it.`);
    } catch (err) {
      setError(positionErrorText(err));
    } finally {
      setLocating(false);
    }
  }

  async function testHere() {
    if (saved.lat == null || saved.lng == null) return;
    setError(null);
    setTest(null);
    setTesting(true);
    try {
      const pos = await readBestPosition({ goodEnoughMeters: 30, maxWaitMs: 12_000 });
      const distance = distanceMeters({ lat: saved.lat, lng: saved.lng }, pos);
      // The same rule as the server: within the distance plus the reading's accuracy (at most 50 m), and not too rough.
      const allowed = pos.accuracy <= 500 && distance <= saved.radiusMeters + Math.min(pos.accuracy, 50);
      setTest({ distance, accuracy: pos.accuracy, allowed });
    } catch (err) {
      setError(positionErrorText(err));
    } finally {
      setTesting(false);
    }
  }

  async function saveLocation() {
    const rough = accuracy != null && accuracy > 100;
    if (
      rough &&
      !(await confirmDialog({
        title: "This location is not precise",
        message: `The reading is only accurate to about ${formatDistance(accuracy!)}. A computer without GPS guesses its place from its internet connection, often kilometres off, so phones in the restaurant would be told they are too far. Save it from a phone standing in the restaurant instead. Save this one anyway?`,
        confirmLabel: "Save anyway",
        tone: "primary",
      }))
    ) {
      return;
    }
    await run(
      { lat: latN, lng: lngN, radiusMeters: radiusN, accuracyMeters: accuracy },
      "The restaurant's location and distance are saved.",
    );
  }

  async function run(input: Parameters<typeof save.mutateAsync>[0], done: string) {
    setError(null);
    setNotice(null);
    try {
      await save.mutateAsync(input);
      setNotice(done);
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <Card data-testid="qr-location-card">
      <CardHeader
        icon={MapPin}
        title="QR sign-in: check the guest's location"
        description="When this is on, a guest who scans a table QR code must share their phone's current location, and can sign in only from near the restaurant. Signing in with the table code and PIN is not affected."
      />
      <div className="flex flex-col gap-4">
        <div className="rounded-lg border border-slate-200 px-3 py-2.5">
          <Switch
            id="qr-location-enabled"
            checked={saved.enabled}
            disabled={!canEdit || save.isPending || (!saved.enabled && saved.lat == null)}
            onChange={(v) =>
              run({ enabled: v }, v ? "The location check is on for QR sign-ins." : "The location check is off.")
            }
            label="Require the guest's location to sign in by QR"
            description={
              saved.lat == null
                ? "Save the restaurant's location below first."
                : `Guests must be within ${saved.radiusMeters} m of the saved location.`
            }
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Latitude" htmlFor="qr-location-lat">
            <Input
              id="qr-location-lat"
              inputMode="decimal"
              placeholder="12.971600"
              value={lat}
              disabled={!canEdit}
              onChange={(e) => {
                setLat(e.target.value);
                setAccuracy(null);
              }}
            />
          </Field>
          <Field label="Longitude" htmlFor="qr-location-lng">
            <Input
              id="qr-location-lng"
              inputMode="decimal"
              placeholder="77.594600"
              value={lng}
              disabled={!canEdit}
              onChange={(e) => {
                setLng(e.target.value);
                setAccuracy(null);
              }}
            />
          </Field>
          <Field
            label="Allowed distance (metres)"
            htmlFor="qr-location-radius"
            hint={`${saved.limits.min} to ${saved.limits.max}. 100 m suits most restaurants; make it bigger for a large garden or a weak GPS signal.`}
          >
            <Input
              id="qr-location-radius"
              type="number"
              inputMode="numeric"
              min={saved.limits.min}
              max={saved.limits.max}
              step={10}
              value={radius}
              disabled={!canEdit}
              onChange={(e) => setRadius(e.target.value)}
            />
          </Field>
          <div className="flex flex-col justify-end gap-2">
            {placeOk && (
              <a
                className="inline-flex items-center gap-1.5 text-sm font-medium text-orange-700 hover:underline"
                href={`https://www.google.com/maps?q=${latN},${lngN}`}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={14} aria-hidden="true" />
                Open in Google Maps to check the spot
              </a>
            )}
          </div>
        </div>

        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" icon={Crosshair} loading={locating} onClick={useHere}>
              Use this device's location
            </Button>
            <Button
              type="button"
              loading={save.isPending}
              disabled={!changed}
              onClick={() => void saveLocation()}
            >
              Save location
            </Button>
          </div>
        )}
        {accuracy != null && accuracy > 100 && (
          <Alert tone="warning" title={`This reading is only accurate to about ${formatDistance(accuracy)}`}>
            That usually means this device has no GPS (a computer guesses its place from its internet connection). Use
            a phone standing in the restaurant, with location switched on, for the restaurant's point.
          </Alert>
        )}
        {saved.lat != null && (
          <div className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3" data-testid="qr-location-test">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-slate-700">
                Check what a guest's phone here would get, before or after switching the check on.
              </p>
              <Button type="button" size="sm" variant="secondary" icon={LocateFixed} loading={testing} onClick={testHere}>
                Test from this phone
              </Button>
            </div>
            {test && (
              <Alert tone={test.allowed ? "success" : "warning"}>
                You are about {formatDistance(test.distance)} from the saved point (this reading is accurate to about{" "}
                {formatDistance(test.accuracy)}).{" "}
                {test.allowed
                  ? "A QR sign-in from here would be allowed."
                  : test.accuracy > 500
                    ? "The reading is too rough, so a QR sign-in would be asked to try again with precise location."
                    : `A QR sign-in from here would be refused: it is more than ${saved.radiusMeters} m away. If you are inside the restaurant, save the location again from here or make the distance bigger.`}
              </Alert>
            )}
          </div>
        )}
        {!radiusOk && radius.trim() !== "" && (
          <ErrorText>{`The distance must be a whole number from ${saved.limits.min} to ${saved.limits.max}.`}</ErrorText>
        )}
        {notice && <Alert tone="success">{notice}</Alert>}
        <ErrorText>{error}</ErrorText>
        {insecure && (
          <Alert tone="warning" title="This page is not on HTTPS">
            Phones only share their location with an https:// address. Guests must open the QR link on your https site,
            or the check will stop them signing in.
          </Alert>
        )}
        <p className="text-xs text-slate-500">
          Tip: press <strong>Use this device's location</strong> on a phone while standing in the restaurant. A determined
          person can fake a phone's location, so this stops casual misuse (ordering from home with a photo of the QR code),
          not every trick.
          {saved.updatedByName && saved.updatedAt && (
            <> Last changed by {saved.updatedByName} on {new Date(saved.updatedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}.</>
          )}
        </p>
      </div>
    </Card>
  );
}
