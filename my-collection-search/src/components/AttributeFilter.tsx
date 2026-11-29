"use client";

import React, { useEffect, useState } from "react";
import { Field, HStack, IconButton, Input, NativeSelect, Text } from "@chakra-ui/react";
import { LuStar } from "react-icons/lu";
import { KEY_FILTER_OPTIONS, parseYearBound, type TrackAttributeFilters } from "@/lib/trackFilters";

type AttributeFilterProps = {
  value: TrackAttributeFilters;
  onChange: (next: TrackAttributeFilters) => void;
};

function parseBpm(text: string): number | undefined {
  const n = Number(text);
  return text.trim() !== "" && Number.isFinite(n) && n > 0 ? n : undefined;
}

type Range = { min?: number; max?: number };

/**
 * A range as two boxes; applies on Enter or blur, so typing 126 doesn't search
 * 1 and 12. An inverted range shows an error and applies nothing.
 */
export function RangeFields({
  label,
  unit,
  value,
  onChange,
  parse,
  inputMode,
  minPlaceholder = "Min",
  maxPlaceholder = "Max",
}: {
  label: string;
  /** Names the boxes: "Minimum BPM", "Maximum year". */
  unit: string;
  value: Range;
  onChange: (next: Range) => void;
  parse: (text: string) => number | undefined;
  inputMode: "decimal" | "numeric";
  minPlaceholder?: string;
  maxPlaceholder?: string;
}) {
  const [minText, setMinText] = useState(value.min?.toString() ?? "");
  const [maxText, setMaxText] = useState(value.max?.toString() ?? "");

  // Follow the applied range when a chip or Clear all changes it.
  useEffect(() => setMinText(value.min?.toString() ?? ""), [value.min]);
  useEffect(() => setMaxText(value.max?.toString() ?? ""), [value.max]);

  const min = parse(minText);
  const max = parse(maxText);
  const inverted = min !== undefined && max !== undefined && min > max;

  const apply = () => {
    if (inverted || (min === value.min && max === value.max)) return;
    onChange({ min, max });
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Enter") apply();
  };

  return (
    <Field.Root invalid={inverted}>
      <Field.Label>{label}</Field.Label>
      <HStack gap={2}>
        <Input
          aria-label={`Minimum ${unit}`}
          placeholder={minPlaceholder}
          type="number"
          inputMode={inputMode}
          min={0}
          size="sm"
          fontSize="16px"
          value={minText}
          onChange={(e) => setMinText(e.target.value)}
          onBlur={apply}
          onKeyDown={onKeyDown}
        />
        <Text color="fg.muted">–</Text>
        <Input
          aria-label={`Maximum ${unit}`}
          placeholder={maxPlaceholder}
          type="number"
          inputMode={inputMode}
          min={0}
          size="sm"
          fontSize="16px"
          value={maxText}
          onChange={(e) => setMaxText(e.target.value)}
          onBlur={apply}
          onKeyDown={onKeyDown}
        />
      </HStack>
      <Field.ErrorText>Min must not be above max</Field.ErrorText>
    </Field.Root>
  );
}

/** The BPM range. */
export function BpmFields({ value, onChange }: AttributeFilterProps) {
  return (
    <RangeFields
      label="BPM"
      unit="BPM"
      inputMode="decimal"
      parse={parseBpm}
      value={{ min: value.bpm_min, max: value.bpm_max }}
      onChange={({ min, max }) => onChange({ ...value, bpm_min: min, bpm_max: max })}
    />
  );
}

/**
 * The year range (#1338): the album's original year, else the pressing year.
 * Shared by Tracks and Albums, so it takes the range alone.
 */
export function YearFields({ value, onChange }: { value: Range; onChange: (next: Range) => void }) {
  return (
    <RangeFields
      label="Original year"
      unit="year"
      inputMode="numeric"
      parse={(text) => parseYearBound(text)}
      minPlaceholder="From"
      maxPlaceholder="To"
      value={value}
      onChange={onChange}
    />
  );
}

export function KeyField({ value, onChange }: AttributeFilterProps) {
  return (
    <Field.Root>
      <Field.Label>Key</Field.Label>
      <NativeSelect.Root size="sm">
        <NativeSelect.Field
          aria-label="Key"
          fontSize="16px"
          value={value.key ?? ""}
          onChange={(e) => onChange({ ...value, key: e.currentTarget.value || undefined })}
        >
          <option value="">Any key</option>
          {KEY_FILTER_OPTIONS.map((key) => (
            <option key={key.value} value={key.value}>
              {key.label}
            </option>
          ))}
        </NativeSelect.Field>
        <NativeSelect.Indicator />
      </NativeSelect.Root>
    </Field.Root>
  );
}

export function RatingField({
  value,
  onChange,
  touchTarget = false,
}: AttributeFilterProps & { touchTarget?: boolean }) {
  const setRating = (stars: number) =>
    onChange({ ...value, star_rating: value.star_rating === stars ? undefined : stars });

  return (
    <Field.Root>
      <Field.Label>Minimum rating</Field.Label>
      <HStack gap={0}>
        {[1, 2, 3, 4, 5].map((stars) => {
          const lit = (value.star_rating ?? 0) >= stars;
          return (
            <IconButton
              key={stars}
              aria-label={`${stars} star${stars > 1 ? "s" : ""} and up`}
              aria-pressed={value.star_rating === stars}
              size="sm"
              variant="ghost"
              boxSize={touchTarget ? "44px" : undefined}
              color={lit ? "fg.warning" : "fg.muted"}
              onClick={() => setRating(stars)}
            >
              <LuStar fill={lit ? "currentColor" : "none"} />
            </IconButton>
          );
        })}
      </HStack>
    </Field.Root>
  );
}
