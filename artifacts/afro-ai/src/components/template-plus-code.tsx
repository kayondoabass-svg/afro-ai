import { useState } from "react";
import { fullPlusCode, isShortPlusCode } from "@shared/plus-code";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function TemplatePlusCode({ value, onChange }: { value: string; onChange: (code: string | undefined) => void }) {
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const full = fullPlusCode(value, latitude, longitude);
  return (
    <div className="space-y-2">
      <Label htmlFor="plus-code">Business Plus Code (optional)</Label>
      <Input id="plus-code" value={value} maxLength={20} placeholder="8FVC9G8F+6X" autoCapitalize="characters"
        onChange={e => onChange(e.target.value.toUpperCase() || undefined)} data-testid="input-plus-code" />
      {isShortPlusCode(value) ? (
        <div className="space-y-2 rounded-md border p-2">
          <p className="text-xs text-muted-foreground">This is a short code. Enter the coordinates of a place nearby to complete it.</p>
          <div className="grid grid-cols-2 gap-2">
            <Input value={latitude} inputMode="decimal" placeholder="Latitude" aria-label="Reference latitude" onChange={e => setLatitude(e.target.value)} />
            <Input value={longitude} inputMode="decimal" placeholder="Longitude" aria-label="Reference longitude" onChange={e => setLongitude(e.target.value)} />
          </div>
          <Button type="button" size="sm" variant="outline" disabled={!full} onClick={() => full && onChange(full)}>Use full code</Button>
        </div>
      ) : <p className="text-xs text-muted-foreground">Shown with a map link in your contact section. It is public.</p>}
    </div>
  );
}
