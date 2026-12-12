import React, { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import * as Network from "expo-network";
import { ActivityIndicator, Alert, Modal, Text, View } from "react-native";
import { formatErrorForUser } from "../app/utils/errorHandling";

type LoadingContextValue = {
  runWithLoading: <T>(message: string, operation: () => Promise<T>) => Promise<T>;
};

const LoadingContext = createContext<LoadingContextValue | null>(null);

export function LoadingProvider({ children }: { children: ReactNode }) {
  const pendingOperations = useRef(0);
  const [message, setMessage] = useState("");
  const [visible, setVisible] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [connectionRestored, setConnectionRestored] = useState(false);

  useEffect(() => {
    let mounted = true;
    let wasOffline = false;
    let restoredTimer: ReturnType<typeof setTimeout> | undefined;

    const updateNetworkState = (state: Network.NetworkState) => {
      if (!mounted) return;
      const offline = state.isConnected === false || state.isInternetReachable === false;
      setIsOffline(offline);
      if (offline) {
        wasOffline = true;
        setConnectionRestored(false);
        if (restoredTimer) clearTimeout(restoredTimer);
      } else if (wasOffline && state.isConnected && state.isInternetReachable !== false) {
        wasOffline = false;
        setConnectionRestored(true);
        restoredTimer = setTimeout(() => setConnectionRestored(false), 3500);
      }
    };

    void Network.getNetworkStateAsync().then(updateNetworkState).catch(() => {});
    const subscription = Network.addNetworkStateListener(updateNetworkState);
    return () => {
      mounted = false;
      subscription.remove();
      if (restoredTimer) clearTimeout(restoredTimer);
    };
  }, []);

  const runWithLoading = useCallback<LoadingContextValue["runWithLoading"]>(async (label, operation) => {
    pendingOperations.current += 1;
    setMessage(label);
    setVisible(true);
    try {
      return await operation();
    } catch (error) {
      console.error(`Operation failed: ${label}`, error);
      Alert.alert("حصل خطأ", formatErrorForUser(error));
      return undefined as Awaited<ReturnType<typeof operation>>;
    } finally {
      pendingOperations.current = Math.max(0, pendingOperations.current - 1);
      if (pendingOperations.current === 0) {
        setVisible(false);
        setMessage("");
      }
    }
  }, []);

  return (
    <LoadingContext.Provider value={{ runWithLoading }}>
      {children}
      {(isOffline || connectionRestored) && (
        <View
          accessibilityRole="alert"
          style={{
            position: "absolute",
            top: 48,
            left: 16,
            right: 16,
            zIndex: 20,
            padding: 14,
            borderRadius: 12,
            backgroundColor: isOffline ? "#991b1b" : "#166534",
            elevation: 8,
          }}
        >
          <Text style={{ color: "white", textAlign: "center", fontWeight: "700" }}>
            {isOffline
              ? "الاتصال بالإنترنت مقطوع. احفظ شغلك وحاول تاني بعد رجوع الاتصال."
              : "رجع الاتصال بالإنترنت."}
          </Text>
        </View>
      )}
      <Modal transparent visible={visible} animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
        <View style={{ flex: 1, backgroundColor: "rgba(15, 23, 42, 0.38)", alignItems: "center", justifyContent: "center" }}>
          {(isOffline || connectionRestored) && (
            <View
              accessibilityRole="alert"
              style={{
                position: "absolute",
                top: 48,
                left: 16,
                right: 16,
                padding: 14,
                borderRadius: 12,
                backgroundColor: isOffline ? "#991b1b" : "#166534",
                elevation: 12,
              }}
            >
              <Text style={{ color: "white", textAlign: "center", fontWeight: "700" }}>
                {isOffline
                  ? "الاتصال بالإنترنت مقطوع. احفظ شغلك وحاول تاني بعد رجوع الاتصال."
                  : "رجع الاتصال بالإنترنت."}
              </Text>
            </View>
          )}
          <View style={{ minWidth: 190, maxWidth: "85%", paddingHorizontal: 24, paddingVertical: 20, borderRadius: 16, backgroundColor: "white", alignItems: "center", gap: 12, elevation: 8 }}>
            <ActivityIndicator size="large" color="#34699A" />
            <Text accessibilityRole="alert" style={{ color: "#1e293b", fontSize: 16, fontWeight: "600", textAlign: "center" }}>{message}</Text>
          </View>
        </View>
      </Modal>
    </LoadingContext.Provider>
  );
}

export function useLoading() {
  const context = useContext(LoadingContext);
  if (!context) throw new Error("useLoading must be used inside LoadingProvider");
  return context;
}
