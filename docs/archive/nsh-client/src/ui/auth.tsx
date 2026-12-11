/** The sign-in screen: shown until a token is stored. */

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { api, setToken } from "../api";
import { authed } from "../store";
import { C, FONT } from "./palette";

type Mode = "login" | "register";

export function AuthScreen() {
  const email = signal("");
  const password = signal("");
  const mode = signal<Mode>("login");
  const error = signal<string | null>(null);
  const busy = signal(false);

  async function submit() {
    if (busy()) return;
    const address = email().trim();
    const secret = password();
    if (!address || !secret) {
      error.set("请输入邮箱和密码");
      return;
    }
    busy.set(true);
    error.set(null);
    try {
      const res =
        mode() === "login"
          ? await api.login(address, secret)
          : await api.register(address, secret);
      await setToken(res.token);
      authed.set(true);
    } catch (e) {
      error.set((e as Error).message);
    } finally {
      busy.set(false);
    }
  }

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: C.bg,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: 28,
      }}
    >
      <View style={{ width: "100%", maxWidth: 340, gap: 14 }}>
        <Text
          style={{
            fontSize: 26,
            fontWeight: 700,
            color: C.text,
            fontFamily: FONT,
            textAlign: "center",
          }}
        >
          Focus
        </Text>
        <Text
          style={{
            fontSize: 13,
            color: C.muted,
            fontFamily: FONT,
            textAlign: "center",
          }}
        >
          {mode() === "login" ? "登录以同步你的任务" : "注册一个新账号"}
        </Text>

        <Input
          value={email()}
          placeholder="邮箱"
          accessibilityLabel="邮箱"
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          onChange={({ value }) => email.set(value)}
          onSubmit={submit}
          style={{
            fontSize: 14,
            color: C.text,
            fontFamily: FONT,
            backgroundColor: C.bg,
            borderWidth: 1,
            borderColor: C.border,
            borderRadius: 8,
            paddingHorizontal: 12,
            paddingVertical: 11,
          }}
        />
        <Input
          value={password()}
          placeholder="密码"
          accessibilityLabel="密码"
          masked
          onChange={({ value }) => password.set(value)}
          onSubmit={submit}
          style={{
            fontSize: 14,
            color: C.text,
            fontFamily: FONT,
            backgroundColor: C.bg,
            borderWidth: 1,
            borderColor: C.border,
            borderRadius: 8,
            paddingHorizontal: 12,
            paddingVertical: 11,
          }}
        />

        <If when={error() !== null}>
          <Text
            style={{ fontSize: 12.5, color: C.danger, fontFamily: FONT }}
          >
            {error() ?? ""}
          </Text>
        </If>

        <View
          role="button"
          accessibilityLabel={mode() === "login" ? "登录" : "注册"}
          hoverStyle={{ opacity: 0.9 }}
          onPress={submit}
          style={{
            paddingVertical: 11,
            borderRadius: 8,
            backgroundColor: busy() ? C.faint : C.accent,
            alignItems: "center",
          }}
        >
          <Text
            style={{
              fontSize: 14.5,
              color: "#ffffff",
              fontFamily: FONT,
              fontWeight: 600,
            }}
          >
            {mode() === "login" ? "登录" : "注册"}
          </Text>
        </View>

        <Text
          role="button"
          accessibilityLabel={
            mode() === "login" ? "去注册" : "去登录"
          }
          onPress={() =>
            mode.update((m) => (m === "login" ? "register" : "login"))
          }
          style={{
            fontSize: 13,
            color: C.accent,
            fontFamily: FONT,
            textAlign: "center",
          }}
        >
          {mode() === "login" ? "没有账号？去注册" : "已有账号？去登录"}
        </Text>
      </View>
    </View>
  );
}
