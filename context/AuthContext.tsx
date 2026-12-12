import * as SecureStore from "expo-secure-store";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  User,
  UserCredential,
} from "firebase/auth";
import { Platform } from "react-native";
import { createContext, ReactNode, useContext, useEffect, useState } from "react";
import { useLoading } from "./LoadingContext";
import { auth } from "../app/firebase/firebase";

interface AuthContextType {
  user: User | null;
  register: (email: string, password: string) => Promise<boolean>;
  login: (email: string, password: string) => Promise<boolean>;
  logout: () => Promise<boolean>;
  loading: boolean;
}

export const AuthContext = createContext<AuthContextType | null>(null);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const { runWithLoading } = useLoading();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const supportsSecureStore = Platform.OS !== "web";

  useEffect(() => {
    if (!supportsSecureStore) return;

    (async () => {
      const storedUser = await SecureStore.getItemAsync("user");
      if (storedUser) {
        setUser(JSON.parse(storedUser));
      }
      setLoading(false);
    })();
  }, [supportsSecureStore]);
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        setUser(currentUser);
        if (supportsSecureStore) {
          await SecureStore.setItemAsync("user", JSON.stringify(currentUser));
        }
      } else {
        setUser(null);
        if (supportsSecureStore) {
          await SecureStore.deleteItemAsync("user");
        }
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, [supportsSecureStore]);

 
  const register = async (email: string, password: string) => {
    const result = await runWithLoading("جاري إنشاء الحساب...", () =>
      createUserWithEmailAndPassword(auth, email, password),
    );
    return !!result;
  };

  const login = async (email: string, password: string) => {
    try {
      const userCredential: UserCredential = await runWithLoading(
        "جاري تسجيل الدخول...",
        () => signInWithEmailAndPassword(auth, email, password),
      );
      if (!userCredential) return false;
      const currentUser = userCredential.user;
      if (currentUser) {
        const token = await currentUser.getIdToken(); 
        if (supportsSecureStore) {
          await SecureStore.setItemAsync("userToken", token);
        }
      }
      return !!currentUser;

    } catch (error: any) {
      console.error("Login error:", error.message);
      throw error; 
    }
  };


  const logout = async () => {
    const signedOut = await runWithLoading("جاري تسجيل الخروج...", async () => {
      await signOut(auth);
      return true;
    });
    if (!signedOut) return false;
    if (supportsSecureStore) {
      await SecureStore.deleteItemAsync("user");
    }

    setUser(null); 
    return true;
  };


  return (
    <AuthContext.Provider value={{ user, register, login, logout, loading }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
};
