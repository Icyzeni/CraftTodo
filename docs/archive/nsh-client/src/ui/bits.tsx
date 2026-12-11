/** Small shared pieces: icons, the task checkbox, the priority flag. */

import { Text, View } from "nsh";
import type { JSX } from "nsh";
import { C, FONT, dark } from "./palette";

/** A line icon drawn from text glyphs so it looks the same on every backend. */
export function Icon(props: { glyph: string; size?: number; color?: string }) {
  return (
    <Text
      style={{
        fontSize: props.size ?? 15,
        color: props.color ?? C.muted,
        fontFamily: FONT,
        lineHeight: props.size ?? 15,
      }}
    >
      {props.glyph}
    </Text>
  );
}

/** The round checkbox. Empty ring when open, filled red with a check when done. */
export function Checkbox(props: {
  checked: boolean;
  priority: number;
  onPress: () => void;
  size?: number;
}) {
  const size = () => props.size ?? 18;
  const ringColor = () =>
    props.priority < 4 ? priorityColor(props.priority) : C.faint;
  return (
    <View
      role="checkbox"
      accessibilityState={{ checked: props.checked }}
      accessibilityLabel={props.checked ? "标记为未完成" : "标记为完成"}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: C.btnBg }}
      style={{
        width: size() + 10,
        height: size() + 10,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: (size() + 10) / 2,
      }}
    >
      <View
        style={{
          width: size(),
          height: size(),
          borderRadius: size() / 2,
          borderWidth: props.checked ? 0 : 1.5,
          borderColor: ringColor(),
          backgroundColor: props.checked ? C.accent : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <If when={props.checked}>
          <Text style={{ fontSize: 11, color: C.white, fontWeight: 700, lineHeight: 14 }}>
            ✓
          </Text>
        </If>
      </View>
    </View>
  );
}

export function priorityColor(priority: number): string {
  switch (priority) {
    case 1:
      return "#db4035";
    case 2:
      return "#ff9a14";
    case 3:
      return "#4073ff";
    default:
      return C.faint;
  }
}

/** A plain text button: no border, grey hover, 6px radius (Todoist style). */
export function TextButton(props: {
  label: string;
  onPress: () => void;
  color?: string;
  glyph?: string;
}) {
  return (
    <View
      role="button"
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: C.btnBg }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 6,
      }}
    >
      <If when={props.glyph}>
        <Text style={{ fontSize: 13, color: props.color ?? C.btnText, fontFamily: FONT }}>
          {props.glyph}
        </Text>
      </If>
      <Text style={{ fontSize: 13, color: props.color ?? C.btnText, fontFamily: FONT }}>
        {props.label}
      </Text>
    </View>
  );
}

/** Todoist's red primary button. */
export function PrimaryButton(props: { label: string; onPress: () => void; glyph?: string }) {
  return (
    <View
      role="button"
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: dark() ? "#ff8a80" : "#c43f33" }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        backgroundColor: C.accent,
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: 6,
      }}
    >
      <If when={props.glyph}>
        <Text style={{ fontSize: 14, color: C.white, fontFamily: FONT }}>
          {props.glyph}
        </Text>
      </If>
      <Text style={{ fontSize: 14, color: C.white, fontWeight: 600, fontFamily: FONT }}>
        {props.label}
      </Text>
    </View>
  );
}

/** Full-screen scrim behind a modal; centers its child card. */
export function ModalBackdrop(props: { onPress: () => void }) {
  return (
    <View
      onPress={props.onPress}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: C.backdrop,
        zIndex: 50,
        alignItems: "center",
        justifyContent: "center",
      }}
    />
  );
}

/** The centered modal card. Callers put a Scroll inside. */
export function ModalCard(props: {
  children?: JSX.Element;
  width?: number;
  maxHeight?: `${number}%` | number;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      style={{
        width: props.width ?? 540,
        maxHeight: props.maxHeight ?? "86%",
        borderRadius: 12,
        backgroundColor: C.white,
        boxShadow: C.shadow,
        paddingTop: 0,
      }}
    >
      {props.children}
    </View>
  );
}

/** A project's color dot. */
export function Dot(props: { color: string; size?: number }) {
  return (
    <View
      style={{
        width: props.size ?? 9,
        height: props.size ?? 9,
        borderRadius: (props.size ?? 9) / 2,
        backgroundColor: props.color,
      }}
    />
  );
}

/** A pill button used across the app. */
export function Pill(props: {
  label: string;
  onPress?: () => void;
  active?: boolean;
  color?: string;
  icon?: string;
}) {
  return (
    <View
      role="button"
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: props.active ? C.accentSoft : C.btnBg }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 6,
        backgroundColor: props.active ? C.accentSoft : "transparent",
        borderWidth: 1,
        borderColor: props.active ? "#f7d5d0" : C.inputBorder,
      }}
    >
      <If when={props.icon}>
        <Icon glyph={props.icon ?? ""} size={11} color={props.color ?? C.muted} />
      </If>
      <Text
        style={{
          fontSize: 12,
          color: props.active ? C.accent : props.color ?? C.muted,
          fontFamily: FONT,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}
