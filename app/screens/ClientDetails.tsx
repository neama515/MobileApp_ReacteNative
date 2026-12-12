import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import DateTimePicker from "@react-native-community/datetimepicker";
import { Picker } from "@react-native-picker/picker";
import * as Print from "expo-print";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import {
  addDoc,
  collection,
  deleteField,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  Alert,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import type { TextInputInstance, ViewInstance } from "react-native";
import { captureRef } from "react-native-view-shot";
import { useAuth } from "../../context/AuthContext";
import { useLoading } from "../../context/LoadingContext";
import { styles } from "../../style/styles";
import { db } from "../firebase/firebase";
import { formatErrorForUser } from "../utils/errorHandling";
import { matchesNormalizedSearch, normalizeSearchText } from "../utils/search";

type Band = {
  id: string;
  name: string;
  price: number;
  type?: "كيلو" | "عدد";
};
type InvoiceItem = Band & { qty: number };
const normalizeBandName = (value: string) => value.trim().toLocaleLowerCase();
const getCatalogDocId = (userId: string, bandName: string) =>
  encodeURIComponent(`${userId}__${normalizeBandName(bandName)}`);
const getCatalogMarkerId = (userId: string) =>
  userId;
const getCatalogRevisionKey = (userId: string) => `itemCatalogRevision:${userId}`;
const yieldToUI = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const bumpCachedCatalogRevision = async (userId: string) => {
  const key = getCatalogRevisionKey(userId);
  const revision = Number(await AsyncStorage.getItem(key) || 0);
  await AsyncStorage.setItem(key, String(revision + 1));
};
type PaymentMethod =
  | "نقدا"
  | "بنك"
  | "بريد"
  | "فودافون كاش"
  | "أورانج كاش"
  | "اتصالات كاش"
  | "خصم";

type InvoiceReturn = {
  id: string;
  amount: number;
  reason: string;
  date: string;
};

type Invoice = {
  id: string;
  date: string;
  items: InvoiceItem[];
  createdAt: number;
  total: number;
  payments: {
    id: string;
    method: PaymentMethod;
    amount: number;
    date: string;
  }[];
  remaining: number;
  note?: string;
  number?: string;
  returns?: InvoiceReturn[];
};

export default function ClientDetails() {
  const { name, country } = useLocalSearchParams<{
    name: string;
    country: string;
  }>();

  const router = useRouter();
  const params = useLocalSearchParams<{
    id?: string;
    name?: string;
    returnSearch?: string;
    from?: string;

  }>();
  const clientId = params.id as string;
  const goBackToClients = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    if (params.from === "debts") {
      router.replace("/(tabs)/debts");
      return;
    }
    const returnSearch = params.returnSearch || "";
    router.replace(
      `/(tabs)/home?search=${encodeURIComponent(returnSearch)}`,
    );
  };

  const [activeTab, setActiveTab] = useState<"bands" | "invoices">("bands");

  //Bands
  const [bands, setBands] = useState<Band[]>([]);
  const newBandNameRef = useRef("");
  const bandNameInputRef = useRef<TextInputInstance>(null);
  const [catalogSearchTerm, setCatalogSearchTerm] = useState("");
  const catalogSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [newBandPrice, setNewBandPrice] = useState("");
  const [newBandType, setNewBandType] = useState<Band["type"]>();
  const [catalogBands, setCatalogBands] = useState<Band[]>([]);
  const [catalogVisible, setCatalogVisible] = useState(false);
  const [catalogManagementVisible, setCatalogManagementVisible] = useState(false);
  const [catalogManagementSearch, setCatalogManagementSearch] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [qtyInputs, setQtyInputs] = useState<{ [key: string]: string }>({});
  const catalogSearchIndex = useMemo(
    () => activeTab === "bands" && (catalogVisible || catalogManagementVisible)
      ? catalogBands.map((band) => ({
          band,
          normalizedName: normalizeSearchText(band.name),
          normalizedKey: normalizeBandName(band.name),
        }))
      : [],
    [activeTab, catalogBands, catalogManagementVisible, catalogVisible],
  );
  const clientBandsSearchIndex = useMemo(
    () => activeTab === "bands"
      ? bands.map((band) => ({ band, normalizedName: normalizeSearchText(band.name) }))
      : [],
    [activeTab, bands],
  );
  const clientBandNames = useMemo(
    () => catalogVisible ? new Set(bands.map((band) => normalizeBandName(band.name))) : new Set<string>(),
    [bands, catalogVisible],
  );
  const catalogSearchWords = useMemo(
    () => normalizeSearchText(catalogSearchTerm).split(" ").filter(Boolean),
    [catalogSearchTerm],
  );
  const invoiceBandSearchWords = useMemo(
    () => normalizeSearchText(searchTerm).split(" ").filter(Boolean),
    [searchTerm],
  );
  const catalogManagementSearchWords = useMemo(
    () => normalizeSearchText(catalogManagementSearch).split(" ").filter(Boolean),
    [catalogManagementSearch],
  );
  const filteredCatalogSuggestions = useMemo(
    () => catalogVisible ? catalogSearchIndex
      .filter(({ normalizedKey, normalizedName }) =>
        !clientBandNames.has(normalizedKey) &&
        matchesNormalizedSearch(normalizedName, catalogSearchWords),
      )
      .map(({ band }) => band) : [],
    [catalogSearchIndex, catalogSearchWords, catalogVisible, clientBandNames],
  );
  const filteredClientBands = useMemo(
    () => clientBandsSearchIndex
      .filter(({ normalizedName }) => matchesNormalizedSearch(normalizedName, invoiceBandSearchWords))
      .map(({ band }) => band),
    [clientBandsSearchIndex, invoiceBandSearchWords],
  );
  const filteredCatalogManagement = useMemo(
    () => catalogManagementVisible ? catalogSearchIndex
      .filter(({ normalizedName }) => matchesNormalizedSearch(normalizedName, catalogManagementSearchWords))
      .map(({ band }) => band) : [],
    [catalogManagementVisible, catalogSearchIndex, catalogManagementSearchWords],
  );
  useEffect(() => () => {
    if (catalogSearchTimerRef.current) clearTimeout(catalogSearchTimerRef.current);
  }, []);

  // Edit band
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [editBandData, setEditBandData] = useState<Band | null>(null);
  const [savingEditedBand, setSavingEditedBand] = useState(false);
  const [editName, setEditName] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editType, setEditType] = useState<Band["type"]>();

  // Invoices
  const [selectedInvoiceItems, setSelectedInvoiceItems] = useState<
    InvoiceItem[]
  >([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const sortedInvoices = useMemo(
    () => activeTab === "invoices"
      ? [...invoices].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      : [],
    [activeTab, invoices],
  );
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [editSelectedInvoice, setEditSelectedInvoice] = useState(false);
  const [editSelectedInvoiceItem, setEditSelectedInvoiceItem] =
    useState<Invoice | null>(null);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [returnModalVisible, setReturnModalVisible] = useState(false);
  const [returnAmount, setReturnAmount] = useState("");
  const [returnReason, setReturnReason] = useState("");

  const invoiceRef = useRef<ViewInstance | null>(null);
  const invoiceCaptureRef = useRef<ViewInstance | null>(null);
  const { user } = useAuth();
  const { runWithLoading } = useLoading();

  const [initialPayment, setInitialPayment] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    "نقدا" as PaymentMethod,
  );

  const [paymentDate, setPaymentDate] = useState<string>(() => {
    const now = new Date();
    return now.toISOString().split("T")[0];
  });
  console.log("====================================");
  console.log(selectedInvoice);
  console.log("====================================");
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [paymentModal, setPaymentModal] = useState(false);
  const [invoiceId, setInvoiceId] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceNumberSave, setInvoiceNumberSave] = useState("");
  const [invoiceDate, setInvoiceDate] = useState<string>(
    new Date().toISOString(),
  );
  const [showInvoiceDatePicker, setShowInvoiceDatePicker] = useState(false);

  const [paymentsModalVisible, setPaymentsModalVisible] = useState(false);
  const [editPaymentModalVisible, setEditPaymentModalVisible] = useState(false);
  const [editPayment, setEditPayment] = useState<any>(null);
  const [editPaymentAmount, setEditPaymentAmount] = useState("");
  const [editPaymentDate, setEditPaymentDate] = useState(
    new Date().toISOString(),
  );
  const [showEditDatePicker, setShowEditDatePicker] = useState(false);
  const [editPaymentMethod, setEditPaymentMethod] =
    useState<PaymentMethod>("نقدا");

  // Load bands
  useEffect(() => {
    if (!clientId || !user) return;

    const fetchBands = async () => {
      try {
        const snapshot = await getDocs(
          collection(db, "clients", clientId, "items"),
        );

        const fetchedBands = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Band, "id">),
        }));

        setBands(fetchedBands);
      } catch (err) {
        console.error("Error fetching items:", err);
        Alert.alert("تعذر تحميل أصناف العميل", formatErrorForUser(err));
      }
    };

    // Initial reads stay in the background so a slow Firestore response does
    // not leave a full-screen modal blocking every client action.
    void fetchBands();
  }, [clientId, user, runWithLoading]);

  useEffect(() => {
    if (!catalogVisible) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setCatalogVisible(false);
      return true;
    });
    return () => subscription.remove();
  }, [catalogVisible]);

  // Load the root-level shared catalog. Client items are scanned only until
  // the one-time seed marker is written for this account.
  useEffect(() => {
    if (!user || activeTab !== "bands") return;

    let cancelled = false;
    void AsyncStorage.getItem(`itemCatalog:${user.uid}`).then((cachedCatalog) => {
      if (!cancelled && cachedCatalog) {
        setCatalogBands(JSON.parse(cachedCatalog) as Band[]);
      }
    }).catch((error) => {
      console.warn("Could not read the local item catalog cache:", error);
    });

    const fetchCatalog = async () => {
      try {
        const cachedCatalog = await AsyncStorage.getItem(`itemCatalog:${user.uid}`);
        const parsedCache = cachedCatalog ? JSON.parse(cachedCatalog) as Band[] : null;
        if (parsedCache) setCatalogBands(parsedCache);

        const catalogCollection = collection(db, "قائمة البنود");
        const markerRef = doc(catalogCollection, getCatalogMarkerId(user.uid));
        const markerSnapshot = await getDoc(markerRef);
        const markerRevision = Number(markerSnapshot.data()?.revision || 0);
        const cachedRevision = Number(
          await AsyncStorage.getItem(getCatalogRevisionKey(user.uid)) || -1,
        );
        if (
          markerSnapshot.exists() &&
          markerSnapshot.data().seedComplete === true &&
          parsedCache &&
          cachedRevision === markerRevision
        ) {
          await AsyncStorage.removeItem(`itemCatalogSyncWarning:${user.uid}`);
          return;
        }

        const snapshot = await getDocs(
          query(catalogCollection, where("userId", "==", user.uid)),
        );
        const catalogMap = new Map<string, Band>();
        snapshot.docs.forEach((catalogDoc) => {
          const data = catalogDoc.data();
          if (data.catalogMeta === true) return;
          const band = { id: catalogDoc.id, ...(data as Omit<Band, "id">) };
          const key = normalizeBandName(band.name || "");
          if (key) catalogMap.set(key, band);
        });

        const hasCompletedSeed = snapshot.docs.some((catalogDoc) => catalogDoc.data().seedComplete === true);
        if (!hasCompletedSeed) {
          const clientsSnapshot = await getDocs(
            query(collection(db, "clients"), where("userId", "==", user.uid)),
          );
          const itemSnapshots = [] as Awaited<ReturnType<typeof getDocs>>[];
          for (let index = 0; index < clientsSnapshot.docs.length; index += 10) {
            const clientChunk = clientsSnapshot.docs.slice(index, index + 10);
            itemSnapshots.push(...await Promise.all(
              clientChunk.map((client) =>
                getDocs(collection(db, "clients", client.id, "items")),
              ),
            ));
            await yieldToUI();
          }
          const missingBands = new Map<string, Omit<Band, "id">>();
          itemSnapshots.forEach((itemSnapshot) => itemSnapshot.docs.forEach((itemDoc) => {
            const data = itemDoc.data() as Omit<Band, "id">;
            const key = normalizeBandName(data.name || "");
            if (key && !catalogMap.has(key) && !missingBands.has(key)) {
              missingBands.set(key, data);
            }
          }));

          const missingEntries = Array.from(missingBands.entries());
          for (let index = 0; index < missingEntries.length; index += 450) {
            const batch = writeBatch(db);
            missingEntries.slice(index, index + 450).forEach(([key, data]) => {
              const catalogId = getCatalogDocId(user.uid, key);
              batch.set(doc(catalogCollection, catalogId), { ...data, userId: user.uid });
              catalogMap.set(key, { id: catalogId, ...data });
            });
            await batch.commit();
            await yieldToUI();
          }

          await setDoc(markerRef, {
            userId: user.uid,
            catalogMeta: true,
            seedComplete: true,
            revision: markerRevision + 1,
          }, { merge: true });
        }

        const loadedCatalog = Array.from(catalogMap.values());
        setCatalogBands(loadedCatalog);
        await AsyncStorage.setItem(`itemCatalog:${user.uid}`, JSON.stringify(loadedCatalog));
        await AsyncStorage.setItem(
          getCatalogRevisionKey(user.uid),
          String(hasCompletedSeed ? markerRevision : markerRevision + 1),
        );
        await AsyncStorage.removeItem(`itemCatalogSyncWarning:${user.uid}`);
      } catch (err) {
        console.error("Error loading item catalog:", err);
        try {
          const legacy = await AsyncStorage.getItem(`itemCatalog:${user.uid}`);
          if (legacy) {
            setCatalogBands(JSON.parse(legacy) as Band[]);
            const warningKey = `itemCatalogSyncWarning:${user.uid}`;
            if (await AsyncStorage.getItem(warningKey) !== "shown") {
              Alert.alert(
                "قائمة البنود غير متزامنة",
                `تُعرض النسخة المحفوظة على هذا الجهاز، لكن Firestore رفض الوصول للمجموعة الجديدة. انشري القواعد المحدّثة حتى تظهر القائمة على الأجهزة الأخرى.\n\n${formatErrorForUser(err)}`,
              );
              await AsyncStorage.setItem(warningKey, "shown");
            }
            return;
          }

          // Keep the list usable on this device if the new root collection is
          // not yet allowed by deployed Firestore rules.
          const clientsSnapshot = await getDocs(
            query(collection(db, "clients"), where("userId", "==", user.uid)),
          );
          const itemSnapshots = [] as Awaited<ReturnType<typeof getDocs>>[];
          for (let index = 0; index < clientsSnapshot.docs.length; index += 10) {
            const clientChunk = clientsSnapshot.docs.slice(index, index + 10);
            itemSnapshots.push(...await Promise.all(
              clientChunk.map((client) =>
                getDocs(collection(db, "clients", client.id, "items")),
              ),
            ));
            await yieldToUI();
          }
          const uniqueBands = new Map<string, Band>();
          itemSnapshots.forEach((snapshot) => snapshot.docs.forEach((itemDoc) => {
            const data = itemDoc.data() as Omit<Band, "id">;
            const key = normalizeBandName(data.name || "");
            if (key && !uniqueBands.has(key)) uniqueBands.set(key, { id: itemDoc.id, ...data });
          }));
          const cachedBands = Array.from(uniqueBands.values());
          setCatalogBands(cachedBands);
          await AsyncStorage.setItem(`itemCatalog:${user.uid}`, JSON.stringify(cachedBands));
          const warningKey = `itemCatalogSyncWarning:${user.uid}`;
          if (await AsyncStorage.getItem(warningKey) !== "shown") {
            Alert.alert(
              "قائمة البنود غير متزامنة",
              `تم جمع البنود الحالية لهذا الجهاز فقط. انشري القواعد المحدّثة لتخزينها في مجموعة قائمة البنود على Firestore.\n\n${formatErrorForUser(err)}`,
            );
            await AsyncStorage.setItem(warningKey, "shown");
          }
        } catch (fallbackError) {
          console.error("Could not load a local item catalog fallback:", fallbackError);
          Alert.alert("تعذر تحميل قائمة البنود", formatErrorForUser(err));
        }
      }
    };

    // Let the client screen become interactive first. If the user switches to
    // invoices, cancel before starting the one-time catalog sync/seed.
    const timer = setTimeout(() => {
      if (!cancelled) void fetchCatalog();
    }, 1200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeTab, user]);

  // Function to change arabic numbers to english (in price of band)
  function arabicToEnglishNumbers(str: string) {
    return str.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632));
  }

  // Load last 15 invoices
  useEffect(() => {
    if (!clientId || !user) return;

    const fetchInvoices = async () => {
      try {
        const snapshot = await getDocs(
          collection(db, "clients", clientId, "invoices"),
        );

        const fetchedInvoices = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as any),
        }));

        setInvoices(fetchedInvoices);
      } catch (err) {
        console.error("Error fetching invoices:", err);
        Alert.alert("تعذر تحميل الفواتير", formatErrorForUser(err));
      }
    };

    void fetchInvoices();
  }, [clientId, user, runWithLoading]);

  // add band
  const addBand = async () => {
    const bandName = newBandNameRef.current.trim();
    if (!bandName || !newBandPrice || !clientId) return;
    const bandKey = normalizeBandName(bandName);
    if (bands.some((band) => normalizeBandName(band.name) === bandKey)) {
      Alert.alert("البند موجود", "هذا البند موجود بالفعل لدى هذا العميل.");
      return;
    }
    const newBand = {
      name: bandName,
      price: parseFloat(arabicToEnglishNumbers(newBandPrice)),
      type: newBandType,
    };
    if (newBand.type === undefined) {
      delete newBand.type;
    }
    const catalogId = user ? getCatalogDocId(user.uid, bandKey) : "";
    const clientItemRef = doc(collection(db, "clients", clientId, "items"));
    let catalogSyncError: unknown;
    if (user) {
      const batch = writeBatch(db);
      batch.set(clientItemRef, newBand);
      batch.set(doc(db, "قائمة البنود", catalogId), { ...newBand, userId: user.uid }, { merge: true });
      batch.set(
        doc(db, "قائمة البنود", getCatalogMarkerId(user.uid)),
        { userId: user.uid, catalogMeta: true, revision: increment(1) },
        { merge: true },
      );
      try {
        await batch.commit();
        await bumpCachedCatalogRevision(user.uid);
      } catch (error) {
        const code = (error as { code?: string })?.code;
        if (code !== "permission-denied") throw error;
        // Keep the client's item safe even if the new shared-catalog path is
        // not yet allowed by the deployed Firestore rules.
        await setDoc(clientItemRef, newBand);
        catalogSyncError = error;
      }
    } else {
      await setDoc(clientItemRef, newBand);
    }
    const docRef = clientItemRef;
    setBands([...bands, { id: docRef.id, ...newBand }]);
    newBandNameRef.current = "";
    bandNameInputRef.current?.setNativeProps({ text: "" });
    if (catalogSearchTimerRef.current) clearTimeout(catalogSearchTimerRef.current);
    setCatalogSearchTerm("");
    setNewBandPrice("");
    setNewBandType(undefined);
    setCatalogVisible(false);
    if (user) {
      const nextCatalog = [
        ...catalogBands.filter((band) => normalizeBandName(band.name) !== bandKey),
        { id: catalogId, ...newBand },
      ];
      setCatalogBands((previous) => {
        const nextBand = { id: catalogId, ...newBand };
        return previous.some((band) => normalizeBandName(band.name) === bandKey)
          ? previous.map((band) => normalizeBandName(band.name) === bandKey ? nextBand : band)
          : [...previous, nextBand];
      });
      await AsyncStorage.setItem(`itemCatalog:${user.uid}`, JSON.stringify(nextCatalog)).catch(() => {});
      if (catalogSyncError) {
        Alert.alert(
          "تمت إضافة البند للعميل",
          `تم حفظه عند هذا العميل وعلى هذا الجهاز، لكن تعذرت مزامنته مع القائمة المشتركة.\n\n${formatErrorForUser(catalogSyncError)}`,
        );
      }
    }
  };

  const selectCatalogBand = (band: Band) => {
    newBandNameRef.current = band.name;
    bandNameInputRef.current?.setNativeProps({ text: band.name });
    if (catalogSearchTimerRef.current) clearTimeout(catalogSearchTimerRef.current);
    setCatalogSearchTerm(band.name);
    setNewBandPrice(String(band.price));
    setNewBandType(band.type);
    setCatalogVisible(false);
  };

  // edit band
  const saveEditedBand = async () => {
    if (savingEditedBand || !user || !editBandData || !editName.trim() || !editPrice.trim()) return;
    const parsedPrice = Number(arabicToEnglishNumbers(editPrice));
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      Alert.alert("سعر غير صالح", "أدخلي سعرًا صحيحًا للبند.");
      return;
    }
    try {
      setSavingEditedBand(true);
      const oldKey = normalizeBandName(editBandData.name);
      const newKey = normalizeBandName(editName);
      if (
        newKey !== oldKey &&
        catalogBands.some((band) => normalizeBandName(band.name) === newKey)
      ) {
        Alert.alert("الاسم موجود", "يوجد بند آخر بهذا الاسم في القائمة.");
        return;
      }
      const updated: Omit<Band, "id"> = {
        name: editName.trim(),
        price: parsedPrice,
        type: editType,
      };
      if (!clientId) return;
      const currentClientBands = bands.filter(
        (band) => normalizeBandName(band.name) === oldKey,
      );
      if (currentClientBands.length === 0) {
        Alert.alert("البند غير موجود", "افتحي البند من قائمة أصناف هذا العميل لتعديله.");
        return;
      }
      const matchingRefs = currentClientBands.map((band) =>
        doc(db, "clients", clientId, "items", band.id),
      );
      const updateData: Record<string, unknown> = {
        name: updated.name,
        price: updated.price,
        type: editType === undefined ? deleteField() : editType,
      };
      for (let index = 0; index < matchingRefs.length; index += 450) {
        const batch = writeBatch(db);
        matchingRefs.slice(index, index + 450).forEach((ref) => {
          batch.update(ref, updateData);
        });
        await batch.commit();
      }
      try {
        const catalogBatch = writeBatch(db);
        catalogBatch.set(
          doc(db, "قائمة البنود", getCatalogDocId(user.uid, newKey)),
          { ...updated, userId: user.uid },
          { merge: true },
        );
        catalogBatch.set(
          doc(db, "قائمة البنود", getCatalogMarkerId(user.uid)),
          { userId: user.uid, catalogMeta: true, revision: increment(1) },
          { merge: true },
        );
        await catalogBatch.commit();
        await bumpCachedCatalogRevision(user.uid);
      } catch (catalogError) {
        console.error("Could not sync edited item to shared catalog:", catalogError);
        Alert.alert(
          "تم تعديل بند العميل",
          `تعذرت مزامنة التعديل مع قائمة البنود المشتركة.\n\n${formatErrorForUser(catalogError)}`,
        );
      }
      setBands((previous) =>
        previous.map((band) =>
          normalizeBandName(band.name) === oldKey
            ? { ...band, ...updated }
            : band,
        ),
      );
      setSelectedInvoiceItems((previous) =>
        previous.map((item) =>
          normalizeBandName(item.name) === oldKey
            ? { ...item, ...updated }
            : item,
        ),
      );
      const editedCatalogBand = { id: getCatalogDocId(user.uid, newKey), ...updated };
      const editedCatalog = [...catalogBands];
      const matchingIndex = editedCatalog.findIndex(
        (band) => normalizeBandName(band.name) === newKey,
      );
      if (matchingIndex >= 0) editedCatalog[matchingIndex] = editedCatalogBand;
      else editedCatalog.push(editedCatalogBand);
      setCatalogBands(editedCatalog);
      await AsyncStorage.setItem(`itemCatalog:${user.uid}`, JSON.stringify(editedCatalog)).catch(() => {});
      setEditModalVisible(false);
      setEditBandData(null);
    } catch (error) {
      console.error("Error updating catalog band:", error);
      Alert.alert("تعذر تعديل البند", formatErrorForUser(error));
    } finally {
      setSavingEditedBand(false);
    }
  };

  // calc total of all bands of an invoice
  const deleteCatalogBand = async (band: Band) => {
    if (!user) return;
    const bandKey = normalizeBandName(band.name);
    try {
      const catalogBatch = writeBatch(db);
      catalogBatch.delete(doc(db, "قائمة البنود", getCatalogDocId(user.uid, bandKey)));
      catalogBatch.set(
        doc(db, "قائمة البنود", getCatalogMarkerId(user.uid)),
        { userId: user.uid, catalogMeta: true, revision: increment(1) },
        { merge: true },
      );
      await catalogBatch.commit();
      await bumpCachedCatalogRevision(user.uid);
      const updatedCatalog = catalogBands.filter((item) => normalizeBandName(item.name) !== bandKey);
      setCatalogBands(updatedCatalog);
      await AsyncStorage.setItem(`itemCatalog:${user.uid}`, JSON.stringify(updatedCatalog)).catch(() => {});
    } catch (error) {
      console.error("Error deleting catalog band:", error);
      const updatedCatalog = catalogBands.filter((item) => normalizeBandName(item.name) !== bandKey);
      setCatalogBands(updatedCatalog);
      await AsyncStorage.setItem(`itemCatalog:${user.uid}`, JSON.stringify(updatedCatalog)).catch(() => {});
      Alert.alert(
        "تعذر حذف البند من القائمة المشتركة",
        `حُذف من قائمة هذا الجهاز فقط؛ تعذر تحديث Firestore.\n\n${formatErrorForUser(error)}`,
      );
    }
  };

  const calculateTotal = (items: InvoiceItem[]) =>
    items.reduce((sum, item) => sum + item.price * item.qty, 0);
  // Firestore rejects undefined values, while an item's unit is optional.
  const getInvoiceItemsForSave = (items: InvoiceItem[]) =>
    items.map(({ type, ...item }) =>
      type === undefined ? item : { ...item, type },
    );
  // calc total of payments of an invoice
  const getPaidAmount = (invoice: Invoice) =>
    (invoice.payments || []).reduce((sum, p) => sum + p.amount, 0);

  const getReturnedAmount = (invoice: Pick<Invoice, "returns">) =>
    (invoice.returns || []).reduce(
      (sum, item) => sum + Number(item.amount || 0),
      0,
    );

  // العميل قد يكون لديه أكثر من فاتورة؛ المديونية هي مجموع المتبقي في الكل.
  const syncClientRemainingAmount = async (id: string) => {
    const snapshot = await getDocs(collection(db, "clients", id, "invoices"));
    const remainingAmount = snapshot.docs.reduce(
      (sum, invoice) => sum + Math.max(0, Number(invoice.data().remaining || 0)),
      0,
    );
    await updateDoc(doc(db, "clients", id), { remainingAmount });
  };

  // الفاتورة المُرحّل إليها مبلغ قديم كانت تحفظ المتبقي فقط. نستخدم الإجمالي
  // الفعلي للحساب فقط، لكن لا نغيّر total حتى يظل إجمالي الأصناف وحدها.
  const getEffectiveInvoiceTotal = (invoice: {
    total?: number;
    remaining?: number;
    payments?: { amount?: number }[];
    items?: { price?: number; qty?: number }[];
  }) => {
    const paid = (invoice.payments || []).reduce(
      (sum, payment) => sum + Number(payment.amount || 0),
      0,
    );
    const itemsTotal = (invoice.items || []).reduce(
      (sum, item) => sum + Number(item.price || 0) * Number(item.qty || 0),
      0,
    );
    const baseTotal = itemsTotal || Number(invoice.total || 0);
    return Math.max(baseTotal, Number(invoice.remaining || 0) + paid);
  };
  console.log("bands");

  console.log(bands);

  const showInvoiceSaveError = (error: unknown, stage: "save" | "sync" = "save") => {
    const firebaseError = error as { code?: string; message?: string };
    const code = firebaseError?.code;
    const detail = [code, firebaseError?.message].filter(Boolean).join(" — ");
    const isNetworkError = ["unavailable", "deadline-exceeded", "network-request-failed"].includes(code || "");
    const title = stage === "sync" ? "تم حفظ الفاتورة، لكن المزامنة فشلت" : "تعذر حفظ الفاتورة";
    const message = stage === "sync"
      ? "الفاتورة محفوظة، لكن إجمالي مديونية العميل لم يتحدث. حاول مرة أخرى عند استقرار الإنترنت."
      : isNetworkError
        ? "تعذر الاتصال بالخادم. تأكد من الإنترنت وحاول مرة أخرى. لو الفاتورة ظهرت في القائمة، لا تحفظها مرة ثانية."
        : "حصلت مشكلة أثناء حفظ الفاتورة. راجع التفاصيل وحاول مرة أخرى.";
    Alert.alert(title, detail ? `${message}\n\nالتفاصيل: ${detail}` : message);
  };

  // create new invoice
  const createInvoice = async () => {
    try {
      if (!clientId || selectedInvoiceItems.length === 0) return;
      const total = calculateTotal(selectedInvoiceItems);
      const paid = parseFloat(initialPayment) || 0;
      const payments =
        paid > 0
          ? [
            {
              id: Date.now().toString(),
              method: paymentMethod,
              amount: paid,
              date: paymentDate,
            },
          ]
          : [];

      const newInvoice = {
        number: invoiceNumber,
        date: new Date().toLocaleDateString(),
        items: getInvoiceItemsForSave(selectedInvoiceItems),
        createdAt: Date.now(),
        total,
        payments,
        remaining: total - paid,
      };

      const docRef = await addDoc(
        collection(db, "clients", clientId, "invoices"),
        newInvoice,
      );

      setInvoices((prev) => [{ id: docRef.id, ...newInvoice }, ...prev]);

      setSelectedInvoiceItems([]);
      setInitialPayment("");
      setPaymentMethod("بنك");
      setPaymentDate(new Date().toISOString().split("T")[0]);
      setQtyInputs({});
      setInvoiceNumber("");

      void syncClientRemainingAmount(clientId).catch((syncError) => {
        console.error("Invoice saved, but remaining amount sync failed:", syncError);
        showInvoiceSaveError(syncError, "sync");
      });
    } catch (error) {
      console.error("Error creating invoice:", error);
      showInvoiceSaveError(error);
    }
  };

  const onChangeDate = (event: any, selectedDate?: Date) => {
    setShowDatePicker(false);
    if (selectedDate) {
      const localDateString = selectedDate.toISOString().split("T")[0];
      setPaymentDate(localDateString);
    }
  };
  // delete invoice
  const deleteInvoice = async (id: string) => {
    if (!clientId) return;
    await deleteDoc(doc(db, "clients", clientId, "invoices", id));
    await syncClientRemainingAmount(clientId);

    setInvoices((prev) => prev.filter((inv) => inv.id !== id));
  };

  // function of downloading invoice as PDF
  const generatePDF = async (invoice: Invoice) => {
    const total = invoice.items.reduce((sum, i) => sum + i.price * i.qty, 0);
    const paid = (invoice.payments || []).reduce((sum, p) => sum + p.amount, 0);
    const returned = getReturnedAmount(invoice);
    const remaining = invoice.remaining;
    const returnsHTML =
      invoice.returns && invoice.returns.length > 0
        ? `
      <h2 style="margin-top:15px; text-align:center;">المرتجعات</h2>
      <table>
        <thead>
          <tr><th>المبلغ</th><th>السبب</th><th>التاريخ</th></tr>
        </thead>
        <tbody>
          ${invoice.returns
          .map(
            (r) => `
            <tr>
              <td>${r.amount}</td>
              <td style="text-align:right;">${r.reason}</td>
              <td>${new Date(r.date).toISOString().split("T")[0]}</td>
            </tr>
          `,
          )
          .join("")}
        </tbody>
      </table>
    `
        : "";
    const paymentsHTML =
      invoice.payments && invoice.payments.length > 0
        ? `
        ${invoice.note
          ? `
  <div style="margin-top:20px; border:1px dashed black; padding:10px;">
    <h3 style="margin:0; text-align:center;">ملاحظات</h3>
    <p style="margin:5px 0; text-align:right;">${invoice.note}</p>
  </div>
`
          : ""
        }
      <h2 style="margin-top:5px; text-align:center;">الدفعات</h2>
      <table>
        <thead>
          <tr>
            <th>الطريقة</th>
            <th>المبلغ</th>
            <th>التاريخ</th>
          </tr>
        </thead>
        <tbody>
          ${invoice.payments
          .map(
            (p) => `
              <tr>
                <td>${p.method}</td>
                <td>${p.amount}</td>
                <td>${new Date(p.date).toISOString().split("T")[0]}</td>
              </tr>
            `,
          )
          .join("")}
        </tbody>
      </table>
    `
        : `<p style="margin-top:20px; text-align:center; font-weight:bold;">لا يوجد دفعات</p>`;

    const html = `
  <html dir="ltr">
    <head>
      <style>
        body {
          font-family: Arial, sans-serif;
          direction: ltr;
          text-align: left;
        }
        table {
          border-collapse: collapse;
          width: 100%;
          text-align: center;
          margin-top: 10px;
        }
        th, td {
          border: 1px solid black;
          padding: 7px;
        }
        table {
          page-break-inside: auto;
        }
        tr {
          page-break-inside: avoid;
          page-break-after: auto;
        }
        thead {
          display: table-header-group;
        }
        tfoot {
          display: table-footer-group;
        }
      </style>
    </head>
    <body>
      <h1 style="text-align:center;">فاتورة شراء</h1>
      <p><strong>اسم العميل:</strong> ${name}</p>
      <p><strong>البلد:</strong> ${country}</p>
      <p><strong>التاريخ:</strong> ${invoice.date}</p>

      <!-- جدول الأصناف -->
      <table>
        <thead>
          <tr>
            <th>الصنف</th>
            <th>النوع</th>
            <th>السعر</th>
            <th>الكمية</th>
            <th>الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          ${invoice.items
        .map(
          (i) => `
              <tr>
                <td style="text-align:right;">${i.name}</td>
                <td>${i.type}</td>
                <td>${i.price}</td>
                <td>${i.qty}</td>
                <td>${(i.price * i.qty).toFixed(2)}</td>
              </tr>
            `,
        )
        .join("")}
        </tbody>
      </table>

      <!-- جدول الدفعات -->
      ${paymentsHTML}

      <div style="margin-top:20px; border:1px solid black; padding:10px;">
        <p><strong>الإجمالي الكلي:</strong> ${total.toFixed(2)} جنيه</p>
        <p><strong>إجمالي المدفوع:</strong> ${paid.toFixed(2)} جنيه</p>
          <p><strong>إجمالي المرتجعات:</strong> ${returned.toFixed(2)} جنيه</p>

        <p><strong>المتبقي:</strong> ${remaining.toFixed(2)} جنيه</p>
      </div>
    </body>
  </html>
  `;

    const { uri } = await Print.printToFileAsync({ html });
    if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri);
  };

  // function of downloading invoice as an image
  const generateFullInvoiceImage = async (invoice: Invoice) => {
    if (!invoiceCaptureRef.current) return;

    try {
      const uri = await captureRef(invoiceCaptureRef, {
        format: "png",
        quality: 1,
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri);
      } else {
        Alert.alert("خطأ", "المشاركة غير متاحة على هذا الجهاز");
      }
    } catch (error) {
      console.log(error);
      Alert.alert("تعذر إنشاء صورة الفاتورة", formatErrorForUser(error));
    }
  };

  // add payment to invoice
  // const addPaymentToInvoice = async (
  //   clientId: string,
  //   invoiceId: string,
  //   method: PaymentMethod,
  //   amount: number | string
  // ) => {
  //   try {
  //     if (!clientId || !invoiceId) {
  //       Alert.alert("خطأ", "معرّف العميل أو الفاتورة غير موجود");
  //       return;
  //     }

  //     const parsedAmount = Number(amount);
  //     if (isNaN(parsedAmount) || parsedAmount <= 0) {
  //       Alert.alert("خطأ", "أدخل مبلغ صالح للدفعة");
  //       return;
  //     }

  //     const invoiceRef = doc(db, "clients", clientId, "invoices", invoiceId);
  //     const snap = await getDoc(invoiceRef);

  //     if (!snap.exists()) {
  //       Alert.alert("خطأ", "الفاتورة غير موجودة");
  //       return;
  //     }

  //     const data = snap.data();
  //     const total = data.total || 0;

  //     const currentRemaining = data.remaining !== undefined ? data.remaining : total;

  //     if (parsedAmount > currentRemaining) {
  //       Alert.alert("خطأ", "المبلغ أكبر من المتبقي");
  //       return;
  //     }

  //     const newPayment = {
  //       id: Date.now().toString(),
  //       method,
  //       amount: parsedAmount,
  //       date: paymentDate
  //     };

  //     const oldPayments = (data.payments || []) as any[];
  //     const updatedPayments = [...oldPayments, newPayment];

  //     const updatedRemaining = currentRemaining - parsedAmount;

  //     await updateDoc(invoiceRef, {
  //       payments: updatedPayments,
  //       remaining: updatedRemaining,
  //     });

  //     setInvoices((prev) =>
  //       prev.map((inv) =>
  //         inv.id === invoiceId
  //           ? { ...inv, payments: updatedPayments, remaining: updatedRemaining }
  //           : inv
  //       )
  //     );
  //     setPaymentModal(false)
  //     setSelectedInvoice(null)
  //     Alert.alert("تم", "تمت إضافة الدفعة بنجاح ✅");
  //   } catch (error) {
  //     console.error("خطأ أثناء إضافة الدفعة:", error);
  //     Alert.alert("خطأ", "تعذر إضافة الدفعة");
  //   }
  // };

  const addPaymentToInvoice = async (
    clientId: string,
    invoiceId: string,
    method: PaymentMethod,
    amount: number | string,
  ) => {
    try {
      if (!clientId || !invoiceId) {
        Alert.alert("خطأ", "معرّف العميل أو الفاتورة غير موجود");
        return;
      }

      const parsedAmount = Number(amount);
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        Alert.alert("خطأ", "أدخل مبلغ صالح للدفعة");
        return;
      }

      const invoiceRef = doc(db, "clients", clientId, "invoices", invoiceId);
      const snap = await getDoc(invoiceRef);
      if (!snap.exists()) {
        Alert.alert("خطأ", "الفاتورة غير موجودة");
        return;
      }

      const data = snap.data();
      const total = data.total || 0;
      const currentRemaining =
        data.remaining !== undefined ? data.remaining : total;
      if (parsedAmount > currentRemaining) {
        Alert.alert("خطأ", "المبلغ أكبر من المتبقي");
        return;
      }

      // تأكدي paymentDate صالح قبل التخزين
      // const safeDate = paymentDate instanceof Date && !isNaN(paymentDate.getTime())
      //   ? paymentDate
      //   : new Date();

      const newPayment = {
        id: Date.now().toString(),
        method,
        amount: parsedAmount,
        date: paymentDate,
      };

      const oldPayments = (data.payments || []) as any[];
      const updatedPayments = [...oldPayments, newPayment];
      const updatedRemaining = currentRemaining - parsedAmount;

      await updateDoc(invoiceRef, {
        payments: updatedPayments,
        remaining: updatedRemaining,
      });
      await syncClientRemainingAmount(clientId);

      // لو بتعرضي الداتا محلياً، حوّلي Timestamp إلى Date للـ UI
      setInvoices((prev) =>
        prev.map((inv) =>
          inv.id === invoiceId
            ? {
              ...inv,
              payments: updatedPayments.map((p) => ({
                ...p,
                date: p?.date?.toDate
                  ? p.date.toDate()
                  : typeof p.date === "number"
                    ? new Date(p.date)
                    : p.date,
              })),
              remaining: updatedRemaining,
            }
            : inv,
        ),
      );

      setPaymentModal(false);
      setSelectedInvoice(null);
      Alert.alert("تم", "تمت إضافة الدفعة بنجاح ✅");
    } catch (error) {
      console.error("خطأ أثناء إضافة الدفعة:", error);
      Alert.alert("تعذر إضافة الدفعة", formatErrorForUser(error));
    }
  };
  const addReturnToInvoice = async () => {
    if (!clientId || !selectedInvoice) return;

    const amount = Number(returnAmount);
    const reason = returnReason.trim();
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert("خطأ", "أدخل مبلغ مرتجع صحيح");
      return;
    }
    if (!reason) {
      Alert.alert("خطأ", "أدخل سبب المرتجع");
      return;
    }

    try {
      const invoiceRef = doc(db, "clients", clientId, "invoices", selectedInvoice.id);
      const snapshot = await getDoc(invoiceRef);
      if (!snapshot.exists()) {
        Alert.alert("خطأ", "الفاتورة غير موجودة");
        return;
      }

      const data = snapshot.data();
      const currentRemaining = Math.max(0, Number(data.remaining || 0));
      if (amount > currentRemaining) {
        Alert.alert("خطأ", `المرتجع لا يمكن أن يتجاوز المتبقي (${currentRemaining} جنيه)`);
        return;
      }

      const newReturn: InvoiceReturn = {
        id: Date.now().toString(),
        amount,
        reason,
        date: new Date().toISOString(),
      };
      const returns = [...(data.returns || []), newReturn];
      const remaining = currentRemaining - amount;

      await updateDoc(invoiceRef, { returns, remaining });
      await syncClientRemainingAmount(clientId);

      const updatedInvoice = { ...selectedInvoice, returns, remaining };
      setInvoices((prev) =>
        prev.map((invoice) => invoice.id === selectedInvoice.id ? updatedInvoice : invoice),
      );
      setSelectedInvoice(updatedInvoice);
      setReturnAmount("");
      setReturnReason("");
      setReturnModalVisible(false);
      Alert.alert("تم", "تم تسجيل المرتجع وتحديث المديونية");
    } catch (error) {
      console.error("Error adding invoice return", error);
      Alert.alert("تعذر تسجيل المرتجع", formatErrorForUser(error));
    }
  };

  // edit invoice
  const saveInvoiceChanges = async () => {
    if (!clientId || !editSelectedInvoiceItem) return;

    const newTotal = selectedInvoiceItems.reduce(
      (acc, item) => acc + item.price * item.qty,
      0,
    );

    const oldTotal = editSelectedInvoiceItem.total || 0;
    const oldRemaining = editSelectedInvoiceItem.remaining || 0;

    const diff = newTotal - oldTotal;

    const updatedRemaining = oldRemaining + diff;

    const remaining = Math.max(0, updatedRemaining);

    const updatedInvoice = {
      ...editSelectedInvoiceItem,
      number: invoiceNumber,
      items: getInvoiceItemsForSave(selectedInvoiceItems),
      total: newTotal,
      remaining,
      date: new Date(invoiceDate).toLocaleDateString(),
    };

    try {
      await updateDoc(
        doc(db, "clients", clientId, "invoices", editSelectedInvoiceItem.id),
        updatedInvoice,
      );
    } catch (error) {
      console.error("Error updating invoice:", error);
      showInvoiceSaveError(error);
      return;
    }

    setInvoices((prev) =>
      prev.map((inv) =>
        inv.id === editSelectedInvoiceItem.id ? updatedInvoice : inv,
      ),
    );

    setEditSelectedInvoiceItem(null);
    setSelectedInvoiceItems([]);
    setInvoiceDate(new Date().toLocaleDateString("ar-EG"));
    setEditSelectedInvoice(false);
    setQtyInputs({});
    setInvoiceNumber("");

    void syncClientRemainingAmount(clientId).catch((syncError) => {
      console.error("Invoice updated, but remaining amount sync failed:", syncError);
      showInvoiceSaveError(syncError, "sync");
    });
  };

  // function to transfer Remaining of any invoice To LastInvoice
  const transferRemainingToLastInvoice = async (
    clientId: string,
    sourceInvoice: { id: string; number?: string },
    lastInvoiceId: string,
  ) => {
    try {
      if (sourceInvoice.id === lastInvoiceId) {
        Alert.alert("خطأ", "لا يمكن ترحيل المتبقي لنفس الفاتورة");
        return;
      }

      const sourceRef = doc(
        db,
        "clients",
        clientId,
        "invoices",
        sourceInvoice.id,
      );
      const lastRef = doc(db, "clients", clientId, "invoices", lastInvoiceId);

      const sourceSnap = await getDoc(sourceRef);
      const lastSnap = await getDoc(lastRef);

      if (!sourceSnap.exists() || !lastSnap.exists()) {
        Alert.alert("خطأ", "فاتورة غير موجودة");
        return;
      }

      const sourceData = sourceSnap.data();
      const lastData = lastSnap.data();

      const sourceRemaining = sourceData.remaining || 0;
      const lastRemaining = Number(lastData.remaining || 0);

      if (sourceRemaining <= 0) {
        Alert.alert("تنبيه", "الفاتورة القديمة ليس بها متبقي للترحيل");
        return;
      }

      const updatedLastRemaining = lastRemaining + sourceRemaining;

      await updateDoc(lastRef, {
        remaining: updatedLastRemaining,
        note: `مجموع فاتوره ${sourceInvoice.number ? sourceInvoice.number : invoiceNumber} : ${sourceRemaining} جنيه`,
      });

      await updateDoc(sourceRef, {
        remaining: 0,
      });

      await syncClientRemainingAmount(clientId);

      setInvoices((prev) =>
        prev.map((inv) => {
          if (inv.id === lastInvoiceId) {
            return {
              ...inv,
              remaining: updatedLastRemaining,
              note: `مجموع فاتوره ${sourceInvoice.number ? sourceInvoice.number : invoiceNumber} : ${sourceRemaining} جنيه`,
            };
          }
          if (inv.id === sourceInvoice.id) {
            return { ...inv, remaining: 0 };
          }
          return inv;
        }),
      );

      setSelectedInvoice(null);
      setVisible(false);
      setInvoiceNumber("");
      Alert.alert("تم", "تم ترحيل المتبقي للفاتورة الأخيرة ✅");
    } catch (err) {
      console.error("خطأ أثناء الترحيل:", err);
      Alert.alert("تعذر ترحيل المتبقي", formatErrorForUser(err));
    }
  };

  //  حذف دفعة من الفاتورة
  const confirmDeletePayment = (id: string) => {
    if (!clientId || !selectedInvoice) return;
    const currentInvoiceId = selectedInvoice.id;

    Alert.alert("تأكيد الحذف", "هل تريد حذف هذه الدفعة؟", [
      { text: "إلغاء", style: "cancel" },
      {
        text: "حذف",
        style: "destructive",
        onPress: () => runWithLoading("جاري حذف الدفعة...", () => deletePaymentFromInvoice(clientId, currentInvoiceId, id)),
      },
    ]);
  };

  const deletePaymentFromInvoice = async (
    clientId: string,
    invoiceId: string,
    paymentId: string,
  ) => {
    try {
      const invoiceRef = doc(db, "clients", clientId, "invoices", invoiceId);
      const snap = await getDoc(invoiceRef);
      if (!snap.exists()) {
        Alert.alert("خطأ", "الفاتورة غير موجودة");
        return;
      }

      const data = snap.data();
      const payments = data.payments || [];
      const deletedPayment = payments.find((p: any) => p.id === paymentId);
      if (!deletedPayment) {
        Alert.alert("خطأ", "الدفعة غير موجودة");
        return;
      }

      const updatedPayments = payments.filter((p: any) => p.id !== paymentId);
      // حذف دفعة يزيد المتبقي بقيمتها، فيحتفظ بأي مبالغ مُرحّلة بالفعل.
      const remaining = Number(data.remaining || 0) + Number(deletedPayment.amount || 0);

      await updateDoc(invoiceRef, { payments: updatedPayments, remaining });

      // تحديث ملخص العميل لا يجب أن يمنع حذف الدفعة إذا تعذّر مؤقتًا.
      try {
        await syncClientRemainingAmount(clientId);
      } catch (clientUpdateError) {
        console.warn("Could not update client remaining amount", clientUpdateError);
      }

      setInvoices((prev) =>
        prev.map((inv) =>
          inv.id === invoiceId
            ? {
              ...inv,
              payments: updatedPayments,
              remaining,
            }
            : inv,
        ),
      );
      setSelectedInvoice((current) =>
        current?.id === invoiceId
          ? { ...current, payments: updatedPayments, remaining }
          : current,
      );

      Alert.alert("تم", "تم حذف الدفعة بنجاح ✅");
    } catch (error) {
      console.error("خطأ أثناء حذف الدفعة:", error);
      Alert.alert("تعذر حذف الدفعة", formatErrorForUser(error));
    }
  };

  //تعديل دفعة داخل الفاتورة
  const editPaymentInInvoice = async (
    clientId: string,
    invoiceId: string,
    paymentId: string,
    updatedFields: Partial<{
      method: PaymentMethod;
      amount: number;
      date: string;
    }>,
  ) => {
    try {
      const invoiceRef = doc(db, "clients", clientId, "invoices", invoiceId);
      const snap = await getDoc(invoiceRef);

      if (!snap.exists()) {
        Alert.alert("خطأ", "الفاتورة غير موجودة");
        return;
      }

      const data = snap.data();
      const payments = data.payments || [];

      const updatedPayments = payments.map((p: any) =>
        p.id === paymentId ? { ...p, ...updatedFields } : p,
      );

      const total = getEffectiveInvoiceTotal(data);
      const paid = updatedPayments.reduce(
        (sum: number, p: any) => sum + Number(p.amount || 0),
        0,
      );
      const returned = getReturnedAmount(data); // data.returns من Firestore
      const remaining = Math.max(0, total - paid - returned);

      await updateDoc(invoiceRef, {
        payments: updatedPayments,
        remaining,
      });
      await syncClientRemainingAmount(clientId);

      setInvoices((prev) =>
        prev.map((inv) =>
          inv.id === invoiceId
            ? { ...inv, payments: updatedPayments, remaining }
            : inv,
        ),
      );
      setSelectedInvoice(null);
      Alert.alert("تم", "تم تعديل الدفعة بنجاح ✅");
    } catch (error) {
      console.error("خطأ أثناء تعديل الدفعة:", error);
      Alert.alert("تعذر تعديل الدفعة", formatErrorForUser(error));
    }
  };

  //  حفظ التعديلات من مودال التعديل
  const saveEditedPayment = async () => {
    if (!editPayment || !selectedInvoice) return;

    await editPaymentInInvoice(clientId!, selectedInvoice.id, editPayment.id, {
      amount: parseFloat(editPaymentAmount),
      date: editPaymentDate,
      method: editPayment.method,
    });

    setEditPaymentModalVisible(false);
    setPaymentsModalVisible(true);
  };
  const parseArabicDate = (arabic: string) => {
    if (!arabic) return new Date();

    const clean = arabic.replace(/[\u200f\u200e]/g, "").replace(/\s+/g, "");
    const parts = clean.split("/");

    if (parts.length !== 3) {
      return new Date();
    }
    const normalize = (str: string) =>
      str.replace(/[٠-٩]/g, (d) =>
        String("0123456789"["٠١٢٣٤٥٦٧٨٩".indexOf(d)]),
      );

    const day = Number(normalize(parts[0]));
    const month = Number(normalize(parts[1]));
    const year = Number(normalize(parts[2]));

    return new Date(year, month - 1, day);
  };
  console.log("===============hhhhhhhhhh=====================");
  console.log(invoiceDate);
  console.log("====================================");

  return (
    <View style={[styles.container, { justifyContent: "flex-start" }]}>
      {selectedInvoice && (
        <View
          ref={invoiceCaptureRef}
          collapsable={false}
          style={{
            position: "absolute",
            left: -1000,
            top: 0,
            width: 800,
            padding: 10,
            backgroundColor: "white",
          }}
        >
          <Text
            style={{
              fontWeight: "bold",
              fontSize: 24,
              textAlign: "center",
              marginBottom: 1,
            }}
          >
            فاتورة شراء
          </Text>
          <Text
            style={{ fontWeight: "bold", fontSize: 24, textAlign: "center" }}
          >
            {selectedInvoice.number}
          </Text>
          <Text style={{ fontWeight: "bold", fontSize: 18, textAlign: "right" }}>
            اسم العميل: <Text style={{ fontWeight: "400" }}>{name}</Text>
          </Text>
          <Text style={{ fontWeight: "bold", fontSize: 18, textAlign: "right" }}>
            البلد: <Text style={{ fontWeight: "400" }}>{country}</Text>
          </Text>
          <Text style={{ fontWeight: "bold", fontSize: 18, textAlign: "right" }}>
            التاريخ:{" "}
            <Text style={{ fontWeight: "400" }}>{selectedInvoice.date}</Text>
          </Text>

          <View style={{ borderWidth: 1, marginTop: 10 }}>
            <View style={{ flexDirection: "row-reverse", borderBottomWidth: 1 }}>
              <Text style={{ flex: 1, textAlign: "center", padding: 1 }}>
                { }
              </Text>

              <Text
                style={{
                  flex: 2,
                  textAlign: "right",
                  fontWeight: "800",
                  padding: 10,
                  borderLeftWidth: 1,
                }}
              >
                الصنف
              </Text>
              <Text
                style={{
                  flex: 1,
                  textAlign: "center",
                  padding: 10,
                  borderLeftWidth: 1,
                }}
              >
                النوع
              </Text>
              <Text
                style={{
                  flex: 1,
                  textAlign: "center",
                  padding: 10,
                  borderLeftWidth: 1,
                }}
              >
                العدد
              </Text>
              <Text
                style={{
                  flex: 1,
                  textAlign: "center",
                  padding: 10,
                  borderLeftWidth: 1,
                }}
              >
                السعر
              </Text>
              <Text
                style={{
                  flex: 1,
                  textAlign: "center",
                  padding: 10,
                  borderLeftWidth: 1,
                }}
              >
                الإجمالي
              </Text>
            </View>

            {selectedInvoice.items.map((band, index) => (
              <View
                key={band.id}
                style={{ flexDirection: "row-reverse", borderBottomWidth: 1 }}
              >
                <Text style={{ flex: 1, textAlign: "center", padding: 1 }}>
                  {index + 1}
                </Text>

                <Text
                  style={{
                    flex: 2,
                    textAlign: "right",
                    fontWeight: "800",
                    padding: 10,
                    borderLeftWidth: 1,
                  }}
                >
                  {band.name}
                </Text>
                <Text
                  style={{
                    flex: 1,
                    textAlign: "center",
                    padding: 10,
                    borderLeftWidth: 1,
                  }}
                >
                  {band.type}
                </Text>
                <Text
                  style={{
                    flex: 1,
                    textAlign: "center",
                    padding: 10,
                    borderLeftWidth: 1,
                  }}
                >
                  {band.qty}
                </Text>
                <Text
                  style={{
                    flex: 1,
                    textAlign: "center",
                    padding: 10,
                    borderLeftWidth: 1,
                  }}
                >
                  {band.price}
                </Text>
                <Text
                  style={{
                    flex: 1,
                    textAlign: "center",
                    padding: 10,
                    borderLeftWidth: 1,
                  }}
                >
                  {(band.qty * band.price).toFixed(2)}
                </Text>
              </View>
            ))}

            <View
              style={{
                flexDirection: "row-reverse",
                justifyContent: "space-between",
                marginTop: 10,
                paddingHorizontal: 5,
              }}
            >
              <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                الإجمالي الكلي:
              </Text>
              <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                {calculateTotal(selectedInvoice.items)} جنيه
              </Text>
            </View>
            {selectedInvoice.note ? (
              <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                {selectedInvoice.note}
              </Text>
            ) : (
              ""
            )}
            <View style={{
              flexDirection: "row-reverse",
            }}>
              <Text style={{ fontWeight: "bold", fontSize: 16 }}>الدفعات:</Text>
            </View>
            {selectedInvoice.payments?.map((item) => (
              <View
                key={item.id}
                style={{
                  flexDirection: "row-reverse",
                  justifyContent: "space-between",
                  marginTop: 10,
                  paddingHorizontal: 5,
                  backgroundColor: item.method === "خصم" ? "#FFF7A3" : "#fff",
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                  }}
                >
                  <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                    {item.method}:
                  </Text>
                  <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                    {item.amount} جنيه
                  </Text>
                </View>
                <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                  بتاريخ: {new Date(item.date).toISOString().split("T")[0]}
                </Text>
              </View>
            ))}
            {selectedInvoice.returns && selectedInvoice.returns.length > 0 && (
              <>
                <View style={{ flexDirection: "row-reverse" }}>
                  <Text style={{ fontWeight: "bold", fontSize: 16 }}>المرتجعات:</Text>
                </View>
                {selectedInvoice.returns.map((ret) => (
                  <View
                    key={ret.id}
                    style={{
                      flexDirection: "row-reverse",
                      justifyContent: "space-between",
                      paddingVertical: 5,
                      paddingHorizontal: 10,
                      backgroundColor: "#FFE5E5",
                      borderBottomWidth: 1,
                      borderColor: "#ccc",
                    }}
                  >
                    <View>
                      <Text style={{ fontWeight: "bold", fontSize: 16 }}>{ret.amount} جنيه</Text>
                      <Text style={{ fontSize: 14, color: "#555" }}>السبب: {ret.reason}</Text>
                    </View>
                    <Text style={{ fontSize: 12, color: "#888" }}>
                      بتاريخ: {new Date(ret.date).toISOString().split("T")[0]}
                    </Text>
                  </View>
                ))}
                <View style={{ flexDirection: "row-reverse", justifyContent: "space-between", paddingHorizontal: 5 }}>
                  <Text style={{ fontWeight: "bold", fontSize: 16 }}>إجمالي المرتجعات:</Text>
                  <Text style={{ fontWeight: "bold", fontSize: 16 }}>{getReturnedAmount(selectedInvoice)} جنيه</Text>
                </View>
              </>
            )}
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                marginTop: 10,
                paddingHorizontal: 5,
                backgroundColor: "#a4bbd0ff",
              }}
            >
              <Text style={{ fontWeight: "bold", fontSize: 16 }}>المتبقي:</Text>
              <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                {selectedInvoice.remaining} جنيه
              </Text>
            </View>
          </View>
        </View>
      )}

      <View>
        <TouchableOpacity
          style={[
            styles.button,
            { flexDirection: "row", paddingVertical: 10, marginBottom: 0 },
          ]}
          onPress={goBackToClients}
        >
          <Ionicons
            name="arrow-forward"
            size={30}
            color="white"
            style={{ marginRight: 8 }}
          />
          <Text style={[styles.buttonText]}>الرجوع</Text>
        </TouchableOpacity>
        {/* Tabs */}
        <View
          style={{
            flexDirection: "row-reverse",
            justifyContent: "center",
            marginVertical: 5,
            gap: 20,
          }}
        >
          <TouchableOpacity onPress={() => setActiveTab("bands")}>
            <Text style={activeTab === "bands" ? styles.activeTab : styles.tab}>
              الأصناف
            </Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => { setCatalogVisible(false); setActiveTab("invoices"); }}>
            <Text style={activeTab === "invoices" ? styles.activeTab : styles.tab}>
              الفواتير
            </Text>
          </TouchableOpacity>
        </View>
      </View>
      {activeTab === "bands" && (
        <View style={{ flex: 1 }}>
          <View>
            <TouchableOpacity
              onPress={() => {
                setCatalogManagementSearch("");
                setCatalogManagementVisible(true);
                setCatalogVisible(false);
              }}
              style={{ alignSelf: "flex-end", paddingVertical: 8, paddingHorizontal: 10, marginBottom: 4 }}
            >
              <Text style={{ color: "#34699A", fontWeight: "700" }}>
                إدارة قائمة البنود ({catalogBands.length})
              </Text>
            </TouchableOpacity>
            <View
              style={[
                styles.input,
                {
                  flexDirection: "row-reverse",
                  alignItems: "center",
                  paddingHorizontal: 10,
                  paddingVertical: 0,
                },
              ]}
            >
              <Ionicons name="search" size={20} color="#34699A" />
              <TextInput
                ref={bandNameInputRef}
                placeholder="ابحث عن بند محفوظ أو اكتب اسم بند جديد"
                placeholderTextColor="#000"
                onFocus={() => setCatalogVisible(true)}
                onChangeText={(value) => {
                  newBandNameRef.current = value;
                  setCatalogVisible(true);
                  if (catalogSearchTimerRef.current) clearTimeout(catalogSearchTimerRef.current);
                  catalogSearchTimerRef.current = setTimeout(() => {
                    setCatalogSearchTerm(value);
                  }, 120);
                }}
                style={{ flex: 1, paddingVertical: 4, paddingHorizontal: 8, color: "#000", textAlign: "right" }}
              />
            </View>

            {catalogVisible && (
              <View
                style={{ maxHeight: 170, marginTop: -8, marginBottom: 8, borderWidth: 1, borderColor: "#d1d5db", borderRadius: 8, backgroundColor: "white" }}
              >
                <View style={{ flexDirection: "row", justifyContent: "flex-start", paddingHorizontal: 8, paddingVertical: 4, borderBottomWidth: 1, borderColor: "#eee" }}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="إغلاق اقتراحات البنود"
                    onPress={() => setCatalogVisible(false)}
                    style={{ paddingHorizontal: 10, paddingVertical: 4 }}
                  >
                    <Text style={{ color: "#34699A", fontWeight: "700" }}>إغلاق ×</Text>
                  </TouchableOpacity>
                </View>
                <FlatList
                  data={filteredCatalogSuggestions}
                  keyboardShouldPersistTaps="always"
                  keyExtractor={(item, index) => `${item.id}-suggestion-${index}`}
                  ListEmptyComponent={<Text style={{ color: "#555", textAlign: "center", padding: 12 }}>مفيش بنود متاحة للاختيار</Text>}
                  renderItem={({ item }) => (
                    <View style={{ flexDirection: "row-reverse", alignItems: "center", borderBottomWidth: 1, borderColor: "#eee", paddingHorizontal: 8 }}>
                      <TouchableOpacity onPress={() => selectCatalogBand(item)} style={{ flex: 1, paddingVertical: 9 }}>
                        <Text style={{ color: "#000", textAlign: "right" }}>{item.name}</Text>
                        <Text style={{ color: "#34699A", textAlign: "right" }}>{item.price} جنيه</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => { setEditBandData(item); setEditName(item.name); setEditPrice(String(item.price)); setEditType(item.type); setEditModalVisible(true); }} style={{ padding: 7, backgroundColor: "#ebbf24", borderRadius: 6 }}>
                        <Text style={{ color: "#000" }}>تعديل</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => Alert.alert("تأكيد حذف البند", "سيُحذف «" + item.name + "» من القائمة المشتركة فقط. البنود الموجودة عند العملاء والفواتير السابقة ستظل كما هي.", [
                        { text: "إلغاء", style: "cancel" },
                        { text: "حذف", style: "destructive", onPress: () => runWithLoading("جاري حذف الصنف من القائمة...", () => deleteCatalogBand(item)) },
                      ])} style={{ marginLeft: 6, padding: 7, backgroundColor: "#8C1007", borderRadius: 6 }}>
                        <Text style={{ color: "white" }}>حذف</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                />
              </View>
            )}

            <TextInput
              placeholder="السعر لكل وحدة"
              placeholderTextColor="#000"
              value={newBandPrice}
              onChangeText={setNewBandPrice}
              keyboardType="decimal-pad"
              autoCorrect={false}
              style={[styles.input, { textAlign: "left", writingDirection: "ltr" }]}
            />
            <View style={{ flexDirection: "row-reverse", justifyContent: "flex-start", gap: 10, marginBottom: 7 }}>
              {(["عدد", "كيلو"] as const).map((type) => (
                <TouchableOpacity
                  key={type}
                  onPress={() => setNewBandType(type)}
                  style={[
                    styles.typeBtn,
                    { paddingHorizontal: 20 },
                    newBandType === type && { backgroundColor: "#34699A" },
                  ]}
                >
                  <Text style={{ color: newBandType === type ? "white" : "black" }}>{type}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity style={[styles.button, { paddingHorizontal: 22 }]} onPress={() => runWithLoading("جاري إضافة الصنف...", addBand)}>
                <Text style={styles.buttonText}>إضافة صنف</Text>
              </TouchableOpacity>
            </View>
            <TextInput
              placeholder="ابحث عن بند..."
              placeholderTextColor="#000"
              value={searchTerm}
              onChangeText={setSearchTerm}
              style={[styles.input, { marginVertical: 0 }]}
            />
          </View>
          <FlatList
            style={{ flex: 1 }}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            data={filteredClientBands}
            keyExtractor={(item) => item.id}
            renderItem={({ item: band }) => {
              const existing = selectedInvoiceItems.find(
                (i) => i.id === band.id,
              );
              const qty = existing?.qty ?? 0;

              return (
                <View
                  style={{
                    flexDirection: "column",
                    marginBottom: 10,
                    borderWidth: 1,
                    paddingBottom: 10,
                    borderRadius: 10,
                  }}
                  key={band.id}
                >
                  <View
                    style={{
                      flexDirection: "row-reverse",
                      borderBottomWidth: 1,
                      borderColor: "#475569",
                    }}
                  >
                    <Text
                      style={{
                        flex: 2,
                        color: "#000",
                        fontWeight: "800",
                        textAlign: "right",
                        paddingRight: 3,
                        paddingVertical: 10,

                      }}
                    >
                      {band.name}
                    </Text>
                    <Text
                      style={{
                        flex: 1,
                        color: "#000",
                        textAlign: "center",
                        borderLeftWidth: 1,
                        textAlignVertical: "center",
                        paddingVertical: 10,
                      }}
                    >
                      {band.type}
                    </Text>
                    <Text
                      style={{
                        flex: 1,
                        color: "#000",
                        textAlign: "center",
                        textAlignVertical: "center",
                        paddingVertical: 10, borderLeftWidth: 1,

                      }}
                    >
                      {band.price} جنيه
                    </Text>
                  </View>

                  <View
                    style={{
                      flexDirection: "row",
                      gap: 5,
                      alignItems: "center",
                      justifyContent: "flex-end",
                    }}
                  >
                    <TouchableOpacity
                      style={[
                        styles.actionButton,
                        { backgroundColor: "#8C1007", paddingHorizontal: 0 },
                      ]}
                      onPress={() => {
                        Alert.alert(
                          "تأكيد الحذف",
                          "هل أنت متأكد من حذف هذا البند؟",
                          [
                            { text: "إلغاء", style: "cancel" },
                            {
                              text: "حذف",
                              style: "destructive",
                              onPress: () => runWithLoading("جاري حذف الصنف...", async () => {
                                await deleteDoc(doc(db, "clients", clientId, "items", band.id));
                                setBands((previous) => previous.filter((item) => item.id !== band.id));
                                setQtyInputs((previous) => { const next = { ...previous }; delete next[band.id]; return next; });
                              }),
                            },
                          ],
                        );
                      }}
                    >
                      <Text style={styles.actionText}>🗑 حذف</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.actionButton,
                        { backgroundColor: "#ebbf24", paddingHorizontal: 0 },
                      ]}
                      onPress={() => {
                        setEditBandData(band);
                        setEditName(band.name);
                        setEditPrice(band.price.toString());
                        setEditType(band.type);
                        setEditModalVisible(true);
                      }}
                    >
                      <Text style={styles.actionText}>✏️ تعديل</Text>
                    </TouchableOpacity>

                    <TextInput
                      style={styles.qtyInput}
                      value={
                        qtyInputs[band.id] ??
                        selectedInvoiceItems
                          .find((i) => i.id === band.id)
                          ?.qty.toString() ??
                        ""
                      }
                      keyboardType="numeric"
                      onChangeText={(v) => {
                        let val = arabicToEnglishNumbers(v);

                        if (val === ".") {
                          val = "0.";
                        }

                        if (!val.includes(".")) {
                          val = val.replace(/^0+(?=\d)/, "");
                        }

                        setQtyInputs((prev) => ({ ...prev, [band.id]: val }));

                        if (val !== "." && val !== "0." && val !== "") {
                          const n = parseFloat(val) || 0;

                          if (existing) {
                            const updated = selectedInvoiceItems
                              .map((i) =>
                                i.id === band.id ? { ...i, qty: n } : i,
                              )
                              .filter((i) => i.qty > 0);
                            setSelectedInvoiceItems(updated);
                          } else if (n > 0) {
                            setSelectedInvoiceItems([
                              ...selectedInvoiceItems,
                              { ...band, qty: n },
                            ]);
                          }
                        } else {
                          setSelectedInvoiceItems((prev) =>
                            prev.filter((i) => i.id !== band.id),
                          );
                        }
                      }}
                    />
                  </View>
                </View>
              );
            }}
          /></View>
      )}

      {/* Tab Invoices */}
      {activeTab === "invoices" && (
        <View
          style={{
            flex: 1,
            padding: 0,
            width: 340,
            position: "relative",
            left: -14,
          }}
        >
          <View>
            {selectedInvoiceItems.length > 0 ? (
              <View>
                <View style={{ marginBottom: 10 }}>
                  <TextInput
                    value={invoiceNumber}
                    onChangeText={(text) => {
                      setInvoiceNumber(text);
                    }}
                    placeholder="أدخل رقم الفاتورة"
                    placeholderTextColor="black"
                    keyboardType="numeric"
                    style={{
                      borderWidth: 1,
                      borderColor: "black",
                      borderRadius: 8,
                      padding: 8,
                      marginTop: 5,
                      backgroundColor: "#fff453ff",
                    }}
                  />
                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <Text>
                      {editSelectedInvoice ? "تعديل تاريخ الفاتوره:" : ""}
                    </Text>
                    <TouchableOpacity
                      onPress={() => setShowInvoiceDatePicker(true)}
                    >
                      {editSelectedInvoice ? (
                        <Text style={{ marginVertical: 10 }}>
                          {invoiceDate
                            ? new Date(invoiceDate).toLocaleDateString("ar-EG")
                            : ""}
                          {/* {new Date().toLocaleDateString("ar-EG")} */}
                        </Text>
                      ) : (
                        ""
                      )}
                    </TouchableOpacity>
                  </View>

                  {showInvoiceDatePicker && (
                    <DateTimePicker
                      value={invoiceDate ? new Date(invoiceDate) : new Date()}
                      mode="date"
                      display="default"
                      onChange={(event, date) => {
                        setShowInvoiceDatePicker(false);
                        if (date) {
                          setInvoiceDate(date.toISOString());
                        }
                      }}
                    />
                  )}
                </View>

                <View style={{ borderWidth: 1 }}>
                  <View
                    style={{
                      flexDirection: "row",
                      borderBottomWidth: 1,
                      borderColor: "#475569",
                    }}
                  >
                    <Text
                      style={{
                        flex: 0.5,
                        color: "#000",
                        fontWeight: "800",
                        textAlign: "center",
                        paddingRight: 7,
                        paddingVertical: 10, borderLeftWidth: 1,

                      }}
                    ></Text>
                    <Text
                      style={{
                        flex: 1.5,
                        color: "#000",
                        fontWeight: "800",
                        textAlign: "left",
                        paddingRight: 7,
                        paddingVertical: 10,
                        borderLeftWidth: 1,
                      }}
                    >
                      الصنف
                    </Text>
                    <Text
                      style={{
                        flex: 1,
                        color: "#000",
                        textAlign: "center",
                        borderLeftWidth: 1,
                        textAlignVertical: "center",
                        paddingVertical: 10,
                      }}
                    >
                      النوع
                    </Text>
                    <Text
                      style={{
                        flex: 1,
                        color: "#000",
                        textAlign: "center",
                        borderLeftWidth: 1,
                        textAlignVertical: "center",
                        paddingVertical: 10,
                      }}
                    >
                      العدد
                    </Text>
                    <Text
                      style={{
                        flex: 1,
                        color: "#000",
                        textAlign: "center",
                        borderLeftWidth: 1,
                        textAlignVertical: "center",
                        paddingVertical: 10,
                      }}
                    >
                      السعر
                    </Text>
                    <Text
                      style={{
                        flex: 1,
                        color: "#000",
                        textAlign: "center",
                        textAlignVertical: "center",
                        paddingVertical: 10,
                        width: 300,
                      }}
                    >
                      الإجمالي
                    </Text>
                  </View>
                  <ScrollView style={{ maxHeight: 300 }}>
                    {selectedInvoiceItems
                      .filter((band) => band.qty !== 0)
                      .map((band, index) => (
                        <View
                          style={{
                            flexDirection: "row",
                            borderBottomWidth: 1,
                            borderColor: "#475569",
                          }}
                          key={band.id}
                        >
                          <Text
                            style={{
                              flex: 0.5,
                              color: "#000",
                              fontWeight: "800",
                              textAlign: "center",
                              paddingRight: 10,
                              paddingVertical: 10, borderLeftWidth: 1,

                            }}
                          >
                            {index + 1}
                          </Text>
                          <Text
                            style={{
                              flex: 1.5,
                              color: "#000",
                              fontWeight: "800",
                              textAlign: "right",
                              paddingRight: 10,
                              paddingVertical: 10,
                              borderLeftWidth: 1,
                            }}
                          >
                            {band.name}
                          </Text>
                          <Text
                            style={{
                              flex: 1,
                              color: "#000",
                              textAlign: "center",
                              borderLeftWidth: 1,
                              textAlignVertical: "center",
                              paddingVertical: 10,
                            }}
                          >
                            {band.type}
                          </Text>
                          <Text
                            style={{
                              flex: 1,
                              color: "#000",
                              textAlign: "center",
                              borderLeftWidth: 1,
                              textAlignVertical: "center",
                              paddingVertical: 10,
                            }}
                          >
                            {band.qty}
                          </Text>
                          <Text
                            style={{
                              flex: 1,
                              color: "#000",
                              textAlign: "center",
                              borderLeftWidth: 1,
                              textAlignVertical: "center",
                              paddingVertical: 10,
                            }}
                          >
                            {band.price}
                          </Text>
                          <Text
                            style={{
                              flex: 1,
                              color: "#000",
                              textAlign: "center",
                              textAlignVertical: "center",
                              paddingVertical: 10,
                            }}
                          >
                            {(band.qty * band.price).toFixed(2)}
                          </Text>
                        </View>
                      ))}
                  </ScrollView>

                  <View
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      paddingHorizontal: 3,
                    }}
                  >
                    <Text
                      style={{
                        fontWeight: "bold",
                        fontSize: 16,
                        marginVertical: 5,
                        marginRight: 0,
                        textAlign: "center",
                      }}
                    >
                      الإجمالي الكلي:
                    </Text>
                    <Text
                      style={{
                        fontWeight: "bold",
                        fontSize: 16,
                        textAlign: "left",
                        marginVertical: 5,
                      }}
                    >
                      {selectedInvoiceItems
                        .reduce((sum, b) => sum + b.qty * b.price, 0)
                        .toFixed(2)}{" "}
                      جنيه
                    </Text>
                  </View>
                </View>

                <TouchableOpacity
                  disabled={!invoiceNumber?.trim()}
                  style={[
                    styles.button,
                    {
                      marginVertical: 5,
                      backgroundColor: !invoiceNumber?.trim()
                        ? "gray"
                        : "#34699A",
                    },
                  ]}
                  onPress={() => runWithLoading(
                    editSelectedInvoice ? "جاري حفظ الفاتورة..." : "جاري إنشاء الفاتورة...",
                    editSelectedInvoice ? saveInvoiceChanges : createInvoice,
                  )}
                >
                  <Text style={styles.buttonText}>
                    {editSelectedInvoice
                      ? "حفظ التعديلات"
                      : "إنشاء فاتورة جديدة"}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <Text>لم يتم اختيار الأصناف بعد</Text>
            )}
          </View>

          <FlatList
            style={{ flex: 1 }}
            data={sortedInvoices}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.clientBox}
                onPress={() => setSelectedInvoice(item)}
              >
                <Text style={{ fontWeight: "bold", textAlign: "center" }}>
                  رقم الفاتورة: {item.number || "—"}
                </Text>
                <Text style={{ fontWeight: "bold", textAlign: "center" }}>
                  🧾 تاريخ الفاتورة: {item.date || "—"}
                </Text>
              </TouchableOpacity>
            )}
          />
        </View>
      )}

            <Modal
        visible={catalogManagementVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setCatalogManagementVisible(false)}
      >
        <View style={{ flex: 1, justifyContent: "center", padding: 20 }}>
          <Pressable
            onPress={() => setCatalogManagementVisible(false)}
            style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(0,0,0,0.5)" }}
          />
          <View style={{ maxHeight: "80%", backgroundColor: "white", borderRadius: 12, padding: 16 }}>
            <Text style={{ color: "#000", fontSize: 20, fontWeight: "700", textAlign: "right", marginBottom: 12 }}>
              إدارة قائمة البنود
            </Text>
            <TextInput
              placeholder="ابحثي عن بند"
              placeholderTextColor="#666"
              value={catalogManagementSearch}
              onChangeText={setCatalogManagementSearch}
              style={[styles.input, { marginVertical: 0, marginBottom: 10 }]}
            />
            <FlatList
              data={filteredCatalogManagement}
              keyboardShouldPersistTaps="handled"
              keyExtractor={(item, index) => `${item.id}-manage-${index}`}
              ListEmptyComponent={<Text style={{ color: "#555", textAlign: "center", padding: 16 }}>مفيش بنود محفوظة</Text>}
              renderItem={({ item }) => (
                <View style={{ flexDirection: "row-reverse", alignItems: "center", gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderColor: "#eee" }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: "#000", textAlign: "right", fontWeight: "600" }}>{item.name}</Text>
                    <Text style={{ color: "#34699A", textAlign: "right" }}>{item.price} جنيه</Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => {
                      setEditBandData(item);
                      setEditName(item.name);
                      setEditPrice(String(item.price));
                      setEditType(item.type);
                      setEditModalVisible(true);
                    }}
                    style={{ padding: 8, backgroundColor: "#ebbf24", borderRadius: 6 }}
                  >
                    <Text style={{ color: "#000" }}>تعديل</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() =>
                      Alert.alert(
                        "تأكيد حذف البند",
                        "سيُحذف «" + item.name + "» من القائمة المشتركة فقط. البنود الموجودة عند العملاء والفواتير السابقة ستظل كما هي.",
                        [
                          { text: "إلغاء", style: "cancel" },
                          {
                            text: "حذف",
                            style: "destructive",
                            onPress: () => runWithLoading("جاري حذف الصنف من القائمة...", () => deleteCatalogBand(item)),
                          },
                        ],
                      )
                    }
                    style={{ padding: 8, backgroundColor: "#8C1007", borderRadius: 6 }}
                  >
                    <Text style={{ color: "white" }}>حذف</Text>
                  </TouchableOpacity>
                </View>
              )}
            />
            <TouchableOpacity
              onPress={() => setCatalogManagementVisible(false)}
              style={{ alignItems: "center", padding: 12, marginTop: 8 }}
            >
              <Text style={{ color: "#34699A", fontWeight: "700" }}>إغلاق</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

<Modal
        visible={editModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setEditModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalBox,
              {
                flex: 1,
                width: "100%",
                backgroundColor: "white",
                paddingTop: 120,
              },
            ]}
          >
            <Text
              style={{
                fontWeight: 900,
                textAlign: "center",
                fontSize: 30,
                marginBottom: 5,
              }}
            >
              تعديل الصنف
            </Text>
            <TextInput
              value={editName}
              onChangeText={setEditName}
              style={styles.input}
              placeholder="اسم الصنف"
            />
            <TextInput
              value={editPrice}
              onChangeText={setEditPrice}
              style={styles.input}
              keyboardType="numeric"
              placeholder="السعر"
            />
            <View style={{ flexDirection: "row", gap: 10, marginBottom: 10 }}>
              {(["عدد", "كيلو"] as const).map((t) => (
                <TouchableOpacity
                  key={t}
                  onPress={() => setEditType(t)}
                  style={[
                    styles.typeBtn,
                    editType === t && { backgroundColor: "#34699A" },
                  ]}
                >
                  <Text style={{ color: editType === t ? "white" : "black" }}>
                    {t}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity
              style={[styles.button, { marginVertical: 10, opacity: savingEditedBand ? 0.6 : 1 }]}
              onPress={() => runWithLoading("جاري حفظ تعديل الصنف...", saveEditedBand)}
              disabled={savingEditedBand}
            >
              <Text style={styles.buttonText}>{savingEditedBand ? "جاري الحفظ..." : "حفظ"}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.button]}
              onPress={() => setEditModalVisible(false)}
            >
              <Text style={styles.buttonText}>إلغاء</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!selectedInvoice}
        transparent={false}
        animationType="slide"
        onRequestClose={() => setSelectedInvoice(null)}
      >
        <StatusBar hidden />

        <View
          style={[
            styles.modalOverlay,
            {
              flex: 1,
              backgroundColor: "white",
            },
          ]}
        >
          <View
            style={[
              styles.modalBox,
              {
                flex: 1,
                width: "100%",
                backgroundColor: "white",
                paddingTop: 20,
              },
            ]}
          >
            {selectedInvoice && (
              <View
                style={[{ flex: 1, width: "100%", backgroundColor: "white" }]}
              >
                <View style={[styles.actions, { margin: 0 }]}>
                  <TouchableOpacity
                    style={[styles.button, { margin: 0 }]}
                    onPress={() => runWithLoading("جاري تجهيز صورة الفاتورة...", () => generateFullInvoiceImage(selectedInvoice!))}
                  >
                    <Text style={styles.buttonText}>تحميل صوره</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.button, { margin: 0 }]}
                    onPress={() => runWithLoading("جاري تجهيز ملف PDF...", () => generatePDF(selectedInvoice))}
                  >
                    <Text style={styles.buttonText}>تحميل PDF</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.button, { paddingHorizontal: 40 }]}
                    onPress={() => {
                      setSelectedInvoice(null);
                    }}
                  >
                    <Text style={styles.buttonText}>إغلاق</Text>
                  </TouchableOpacity>
                </View>

                <View
                  ref={invoiceRef}
                  collapsable={false}
                  style={{
                    padding: 0,
                    margin: 0,
                  }}
                >
                  <Text
                    style={{
                      fontWeight: "bold",
                      fontSize: 20,
                      textAlign: "center",
                      margin: 0,
                      padding: 0,
                    }}
                  >
                    فاتورة شراء
                  </Text>

                  <Text
                    style={{
                      fontWeight: "bold",
                      fontSize: 20,
                      textAlign: "center",
                    }}
                  >
                    {selectedInvoice.number}
                  </Text>
                  <Text
                    style={{
                      fontWeight: "bold",
                      fontSize: 16,
                      textAlign: "right",
                      margin: 0,
                      padding: 0,
                    }}
                  >
                    اسم العميل:
                    <Text style={{ fontWeight: "400" }}>{name}</Text>
                  </Text>

                  <Text
                    style={{
                      fontWeight: "bold",
                      fontSize: 16,
                      textAlign: "right",
                      margin: 0,
                      padding: 0,
                    }}
                  >
                    البلد:
                    <Text style={{ fontWeight: "400" }}>{country}</Text>
                  </Text>

                  <Text
                    style={{
                      fontWeight: "bold",
                      fontSize: 16,
                      textAlign: "right",
                      margin: 0,
                      padding: 0,
                    }}
                  >
                    التاريخ:
                    <Text style={{ fontWeight: "400" }}>
                      {selectedInvoice.date}
                    </Text>
                  </Text>

                  <View style={{ borderWidth: 1, marginTop: 0 }}>
                    <View
                      style={{ flexDirection: "row-reverse", borderBottomWidth: 1 }}
                    >
                      <Text
                        style={{ flex: 1, textAlign: "center", padding: 1 }}
                      ></Text>

                      <Text
                        style={{
                          flex: 1.5,
                          textAlign: "left",
                          fontWeight: "800",
                          padding: 5,
                          borderLeftWidth: 1,
                        }}
                      >
                        الصنف
                      </Text>
                      <Text
                        style={{
                          flex: 1,
                          textAlign: "center",
                          padding: 5,
                          borderLeftWidth: 1,
                        }}
                      >
                        النوع
                      </Text>
                      <Text
                        style={{
                          flex: 1,
                          textAlign: "center",
                          padding: 5,
                          borderLeftWidth: 1,
                        }}
                      >
                        العدد
                      </Text>
                      <Text
                        style={{
                          flex: 1,
                          textAlign: "center",
                          padding: 5,
                          borderLeftWidth: 1,
                        }}
                      >
                        السعر
                      </Text>
                      <Text
                        style={{
                          flex: 1,
                          textAlign: "center",
                          paddingHorizontal: 2,
                          paddingVertical: 3,
                          fontSize: 13,
                          borderLeftWidth: 1,
                        }}
                      >
                        الإجمالي
                      </Text>
                    </View>

                    <ScrollView style={{ maxHeight: 190 }}>
                      {selectedInvoice.items.map((band, index) => (
                        <View
                          key={band.id}
                          style={{ flexDirection: "row-reverse", borderBottomWidth: 1 }}
                        >
                          <Text
                            style={{ flex: 1, textAlign: "center", padding: 1 }}
                          >
                            {index + 1}
                          </Text>
                          <Text
                            style={{
                              flex: 1.5,
                              textAlign: "left",
                              fontWeight: "800",
                              padding: 5,
                              borderLeftWidth: 1,
                            }}
                          >
                            {band.name}
                          </Text>
                          <Text
                            style={{
                              flex: 1,
                              textAlign: "center",
                              padding: 5,
                              borderLeftWidth: 1,
                            }}
                          >
                            {band.type}
                          </Text>
                          <Text
                            style={{
                              flex: 1,
                              textAlign: "center",
                              padding: 5,
                              borderLeftWidth: 1,
                            }}
                          >
                            {band.qty}
                          </Text>
                          <Text
                            style={{
                              flex: 1,
                              textAlign: "center",
                              padding: 5,
                              borderLeftWidth: 1,
                            }}
                          >
                            {band.price}
                          </Text>
                          <Text
                            style={{
                              flex: 1,
                              textAlign: "center",
                              padding: 2,
                              fontSize: 20,
                              borderLeftWidth: 1,
                            }}
                          >
                            {(band.qty * band.price).toFixed(2)}
                          </Text>
                        </View>
                      ))}
                    </ScrollView>

                    <View
                      style={{
                        flexDirection: "row-reverse",
                        justifyContent: "space-between",
                        marginTop: 0,
                        paddingHorizontal: 0,
                      }}
                    >
                      <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                        الإجمالي الكلي:
                      </Text>
                      <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                        {calculateTotal(selectedInvoice.items)}جنيه
                      </Text>
                    </View>
                    {selectedInvoice.note ? (
                      <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                        {selectedInvoice.note}
                      </Text>
                    ) : (
                      ""
                    )}
                    <ScrollView style={{ maxHeight: 80 }}>
                      {/* {selectedInvoice.payments?.map((item) => (
                        <View
                          key={item.id}
                          style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            marginTop: 0,
                            paddingHorizontal: 5,
                          }}
                        >
                          <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                            دفعة {item.method}:
                            |</Text>
                          <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                            {item.amount} جنيه
                            |</Text>
                          <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                            بتاريخ: {new Date(item.date).toISOString().split("T")[0]}
                          </Text>
                        </View>
                      ))} */}
                      {selectedInvoice.payments?.map((item) => (
                        <View
                          key={item.id}
                          style={{
                            flexDirection: "row-reverse",
                            justifyContent: "space-between",
                            alignItems: "center",
                            borderBottomWidth: 1,
                            borderColor: "#ccc",
                            paddingVertical: 5,
                            paddingHorizontal: 10,
                          }}
                        >
                          <View>
                            <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                              دفعة {item.method} | {item.amount} جنيه
                            </Text>
                            <Text style={{ fontSize: 14, color: "#555" }}>
                              بتاريخ:{" "}
                              {new Date(item.date).toISOString().split("T")[0]}
                            </Text>
                          </View>

                          <View style={{ flexDirection: "row-reverse", gap: 5 }}>
                            <TouchableOpacity
                              style={{
                                backgroundColor: "#34699A",
                                paddingVertical: 4,
                                paddingHorizontal: 8,
                                borderRadius: 6,
                              }}
                              onPress={() => {
                                setEditPayment(item);
                                setEditPaymentAmount(String(item.amount));
                                setEditPaymentDate(item.date);
                                setEditPaymentModalVisible(true);
                              }}
                            >
                              <Text
                                style={{ color: "white", fontWeight: "bold" }}
                              >
                                ✏️
                              </Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={{
                                backgroundColor: "#8C1007",
                                minWidth: 44,
                                minHeight: 44,
                                alignItems: "center",
                                justifyContent: "center",
                                borderRadius: 8,
                              }}
                              onPress={() => {
                                if (!clientId || !selectedInvoice) {
                                  Alert.alert("خطأ", "تعذر تحديد الفاتورة");
                                  return;
                                }
                                void runWithLoading("جاري حذف الدفعة...", () => deletePaymentFromInvoice(
                                  clientId,
                                  selectedInvoice.id,
                                  item.id,
                                ));
                              }}
                            >
                              <Text
                                style={{ color: "white", fontWeight: "bold" }}
                              >
                                🗑
                              </Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ))}
                      {selectedInvoice.returns && selectedInvoice.returns.length > 0 && (
                        <>
                          <View style={{ flexDirection: "row-reverse" }}>
                            <Text style={{ fontWeight: "bold", fontSize: 16 }}>المرتجعات:</Text>
                          </View>
                          {selectedInvoice.returns.map((ret) => (
                            <View
                              key={ret.id}
                              style={{
                                flexDirection: "row-reverse",
                                justifyContent: "space-between",
                                paddingVertical: 5,
                                paddingHorizontal: 10,
                                backgroundColor: "#FFE5E5",
                                borderBottomWidth: 1,
                                borderColor: "#ccc",
                              }}
                            >
                              <View>
                                <Text style={{ fontWeight: "bold", fontSize: 16 }}>{ret.amount} جنيه</Text>
                                <Text style={{ fontSize: 14, color: "#555" }}>السبب: {ret.reason}</Text>
                              </View>
                              <Text style={{ fontSize: 12, color: "#888" }}>
                                بتاريخ: {new Date(ret.date).toISOString().split("T")[0]}
                              </Text>
                            </View>
                          ))}
                          <View style={{ flexDirection: "row-reverse", justifyContent: "space-between", paddingHorizontal: 5 }}>
                            <Text style={{ fontWeight: "bold", fontSize: 16 }}>إجمالي المرتجعات:</Text>
                            <Text style={{ fontWeight: "bold", fontSize: 16 }}>{getReturnedAmount(selectedInvoice)} جنيه</Text>
                          </View>
                        </>
                      )}
                      <View
                        style={{
                          flexDirection: "row-reverse",
                          justifyContent: "space-between",
                          marginTop: 0,
                          paddingHorizontal: 5,
                          backgroundColor: "#a4bbd0ff",
                        }}
                      >
                        <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                          المتبقي:
                        </Text>
                        <Text style={{ fontWeight: "bold", fontSize: 16 }}>
                          {selectedInvoice.remaining} جنيه
                        </Text>
                      </View>
                    </ScrollView>
                  </View>
                </View>

                <View
                  style={[
                    styles.actions,
                    {
                      marginTop: 1,
                      alignItems: "center",
                      justifyContent: "center",
                    },
                  ]}
                >
                  <TouchableOpacity
                    style={[styles.button, { marginVertical: 5 }]}
                    onPress={() => {
                      (setPaymentModal(true), setInvoiceId(selectedInvoice.id));
                    }}
                  >
                    <Text style={styles.buttonText}>إضافة دفعه</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.button, { marginVertical: 5, backgroundColor: "#8C1007" }]}
                    onPress={() => setReturnModalVisible(true)}
                  >
                    <Text style={styles.buttonText}>➕ مرتجع</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.button,
                      { paddingHorizontal: 12, backgroundColor: "#34699A" },
                    ]}
                    onPress={() => {
                      setSelectedInvoiceItems(selectedInvoice.items);
                      setInvoiceNumber(selectedInvoice.number || "");

                      console.log("ttttttttttttttttttttttttttttt");

                      console.log(
                        parseArabicDate(selectedInvoice.date).toISOString(),
                      );

                      setInvoiceDate(
                        parseArabicDate(selectedInvoice.date).toISOString(),
                      );

                      setEditSelectedInvoice(true);
                      setEditSelectedInvoiceItem(selectedInvoice);
                      setSelectedInvoice(null);
                      setActiveTab("bands");
                    }}
                  >
                    <Text style={styles.buttonText}>تعديل الفاتورة</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={{
                      backgroundColor: "#8C1007",
                      paddingVertical: 9,
                      paddingHorizontal: 10,
                      borderRadius: 10,
                    }}
                    onPress={() => runWithLoading("جاري حذف الفاتورة...", async () => {
                      await deleteInvoice(selectedInvoice.id);
                      setSelectedInvoice(null);
                    })}
                  >
                    <Text style={styles.actionText}>🗑 حذف</Text>
                  </TouchableOpacity>
                </View>

                <View>
                  <TouchableOpacity
                    style={[
                      styles.button,
                      { paddingHorizontal: 40, backgroundColor: "#34699A" },
                    ]}
                    onPress={() => runWithLoading("جاري ترحيل المبلغ المتبقي...", async () => {
                      if (!clientId || !selectedInvoice) return;

                      if (!selectedInvoice.number) {
                        setVisible(true);
                        return;
                      }

                      const sortedInvoices = [...invoices].sort(
                        (a, b) => b.createdAt - a.createdAt,
                      );
                      const lastInvoice = sortedInvoices[0];

                      if (!lastInvoice) return;

                      await transferRemainingToLastInvoice(
                        clientId,
                        selectedInvoice,
                        lastInvoice.id,
                      );
                    })}
                  >
                    <Text style={styles.buttonText}>
                      اضافه الاجمالي لاخر فاتورة
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        </View>
      </Modal>

      <Modal
        visible={paymentModal}
        transparent
        animationType="slide"
        onRequestClose={() => setPaymentModal(false)}
      >
        <View
          style={{
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            backgroundColor: "rgba(0,0,0,0.5)",
          }}
        >
          <View
            style={{
              backgroundColor: "white",
              padding: 20,
              borderRadius: 10,
              width: "80%",
            }}
          >
            <TextInput
              placeholder="المبلغ المدفوع"
              value={paymentAmount}
              onChangeText={(text) => {
                const cleaned = text.replace(/[^0-9.]/g, "");
                const num = Number(cleaned);

                if (!isNaN(num)) {
                  if (num > selectedInvoice!.remaining) {
                    setPaymentAmount(selectedInvoice!.remaining.toString());
                    Alert.alert(
                      "تنبيه",
                      `المبلغ لا يمكن أن يتجاوز ${selectedInvoice!.remaining} جنيه`,
                    );
                  } else {
                    setPaymentAmount(cleaned);
                  }
                } else {
                  setPaymentAmount("");
                }
              }}
              keyboardType="numeric"
              style={{
                borderWidth: 1,
                borderColor: "#ccc",
                padding: 10,
                marginBottom: 10,
                borderRadius: 5,
              }}
            />

            <Text style={{ fontWeight: "bold" }}>اختر طريقة الدفع:</Text>
            <Picker
              selectedValue={paymentMethod}
              onValueChange={(value) => setPaymentMethod(value)}
            >
              <Picker.Item label="بريد" value="بريد" />
              <Picker.Item label="بنك" value="بنك" />

              <Picker.Item label="نقدا" value="نقدا" />
              <Picker.Item label="فودافون كاش" value="فودافون كاش" />
              <Picker.Item label="أورانج كاش" value="أورانج كاش" />
              <Picker.Item label="اتصالات كاش" value="اتصالات كاش" />
              <Picker.Item label="خصم" value="خصم" />
            </Picker>
            <Text style={{ fontWeight: "bold" }}>
              أضغط علي التاريخ لاختيار تاريخ الدفع:
            </Text>

            <TouchableOpacity onPress={() => setShowDatePicker(true)}>
              {/* <Text style={{ marginVertical: 10 }}>
                {paymentDate ? paymentDate.toLocaleDateString() : "اختر تاريخ الدفع"}
              </Text> */}
              <Text style={{ marginVertical: 10 }}>
                {paymentDate
                  ? new Date(paymentDate).toLocaleDateString("ar-EG")
                  : "اختر تاريخ الدفع"}
              </Text>
            </TouchableOpacity>

            {/* {showDatePicker && (
              <DateTimePicker
                value={paymentDate instanceof Date && !isNaN(paymentDate.getTime()) ? paymentDate : new Date()}
                mode="date"
                display="default"
                onChange={onChangeDate}
              />
            )} */}
            {showDatePicker && (
              <DateTimePicker
                value={new Date(paymentDate)}
                mode="date"
                display="default"
                onChange={onChangeDate}
              />
            )}

            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                marginTop: 20,
              }}
            >
              <TouchableOpacity
                style={[styles.button, { flex: 1, marginRight: 5 }]}
                onPress={() => runWithLoading("جاري تسجيل الدفعة...", async () => {
                  const amountNumber = parseFloat(paymentAmount);

                  if (isNaN(amountNumber) || amountNumber <= 0) {
                    Alert.alert("خطأ", "من فضلك أدخل مبلغ صالح");
                    return;
                  }

                  if (clientId && invoiceId) {
                    await addPaymentToInvoice(
                      clientId,
                      invoiceId,
                      paymentMethod,
                      amountNumber,
                    );
                  }

                  setPaymentModal(false);
                  setPaymentAmount("");
                })}
              >
                <Text style={styles.buttonText}>حفظ</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.button,
                  { flex: 1, marginLeft: 5, backgroundColor: "red" },
                ]}
                onPress={() => setPaymentModal(false)}
              >
                <Text style={styles.buttonText}>إلغاء</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <Modal visible={visible} animationType="slide" transparent>
        <View
          style={{
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            backgroundColor: "rgba(0,0,0,0.5)",
          }}
        >
          <View
            style={{
              backgroundColor: "white",
              padding: 20,
              borderRadius: 10,
              width: "80%",
            }}
          >
            <Text style={{ marginBottom: 10 }}>أدخل رقم الفاتورة:</Text>

            <TextInput
              value={invoiceNumber}
              onChangeText={setInvoiceNumber}
              keyboardType="numeric"
              placeholder="رقم الفاتورة"
              style={{
                borderWidth: 1,
                borderColor: "#ccc",
                padding: 10,
                marginBottom: 20,
                borderRadius: 5,
              }}
            />
            <TouchableOpacity
              disabled={!invoiceNumber?.trim()}
              style={[
                styles.button,
                {
                  margin: 0,
                  backgroundColor: !invoiceNumber?.trim() ? "gray" : "#34699A",
                },
              ]}
              onPress={() => runWithLoading("جاري ترحيل المبلغ المتبقي...", async () => {
                if (!clientId || !selectedInvoice) return;

                const sortedInvoices = [...invoices].sort(
                  (a, b) => b.createdAt - a.createdAt,
                );
                const lastInvoice = sortedInvoices[0];

                if (!lastInvoice) return;

                await transferRemainingToLastInvoice(
                  clientId,
                  selectedInvoice,
                  lastInvoice.id,
                );
              })}
            >
              <Text style={styles.buttonText}>تأكيد الترحيل</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.button, { marginTop: 10 }]}
              onPress={() => setVisible(false)}
            >
              <Text style={styles.buttonText}>الغاء</Text>
            </TouchableOpacity>
            {/* <Button title="تأكيد الترحيل" onPress={() => {
              if (!clientId || !selectedInvoice) return;

              const sortedInvoices = [...invoices].sort(
                (a, b) => b.createdAt - a.createdAt
              );
              const lastInvoice = sortedInvoices[0];

              if (!lastInvoice) return;

              transferRemainingToLastInvoice(
                clientId,
                selectedInvoice.id,
                lastInvoice.id
              );
            }} /> */}
            <View style={{ marginTop: 10 }} />
            {/* <Button title="إلغاء" onPress={() => setVisible(false)} /> */}
          </View>
        </View>
      </Modal>
      {/* <Modal
        visible={paymentsModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPaymentsModalVisible(false)}
      >
        <View
          style={{
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            backgroundColor: "rgba(0,0,0,0.5)",
          }}
        >
          <View
            style={{
              backgroundColor: "white",
              padding: 20,
              borderRadius: 10,
              width: "85%",
              maxHeight: "80%",
            }}
          >
            <Text
              style={{
                fontWeight: "bold",
                fontSize: 25,
                textAlign: "center",
                marginBottom: 10,
                color: "#000",
              }}
            >
              💰 الدفعات
            </Text>

            {selectedInvoice?.payments?.length ? (
              <ScrollView>
                {selectedInvoice.payments.map((payment) => (
                  <View
                    key={payment.id}
                    style={{
                      borderWidth: 1,
                      borderColor: "#ccc",
                      borderRadius: 8,
                      padding: 10,
                      marginBottom: 10,
                    }}
                  >
                    <Text style={{ fontWeight: "bold" }}>
                      الطريقة: <Text style={{ fontWeight: "normal" }}>{payment.method}</Text>
                    </Text>
                    <Text style={{ fontWeight: "bold" }}>
                      المبلغ: <Text style={{ fontWeight: "normal" }}>{payment.amount} جنيه</Text>
                    </Text>
                    <Text style={{ fontWeight: "bold" }}>
                      التاريخ:{" "}
                      <Text style={{ fontWeight: "normal" }}>
                        {new Date(payment.date).toISOString().split("T")[0]}
                      </Text>
                    </Text>

                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        marginTop: 10,
                      }}
                    >
                      <TouchableOpacity
                        style={{
                          backgroundColor: "#34699A",
                          flex: 1,
                          marginRight: 5,
                          paddingVertical: 8,
                          borderRadius: 8,
                        }}
                        onPress={() => {
                          setEditPayment(payment);
                          setEditPaymentModalVisible(true);
                        }}
                      >
                        <Text
                          style={{
                            textAlign: "center",
                            color: "white",
                            fontWeight: "bold",
                          }}
                        >
                          ✏️ تعديل
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={{
                          backgroundColor: "#8C1007",
                          flex: 1,
                          marginLeft: 5,
                          paddingVertical: 8,
                          borderRadius: 8,
                        }}
                        onPress={() => confirmDeletePayment(payment.id)}
                      >
                        <Text
                          style={{
                            textAlign: "center",
                            color: "white",
                            fontWeight: "bold",
                          }}
                        >
                          🗑 حذف
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </ScrollView>
            ) : (
              <Text
                style={{
                  textAlign: "center",
                  color: "#888",
                  fontSize: 16,
                  marginVertical: 20,
                }}
              >
                لا توجد دفعات بعد
              </Text>
            )}

            <TouchableOpacity
              style={{
                backgroundColor: "#34699A",
                paddingVertical: 10,
                borderRadius: 8,
                marginTop: 10,
              }}
              onPress={() => setPaymentsModalVisible(false)}
            >
              <Text
                style={{
                  textAlign: "center",
                  color: "white",
                  fontWeight: "bold",
                  fontSize: 16,
                }}
              >
                إغلاق
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal> */}
      {/* <Modal
        visible={editPaymentModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setEditPaymentModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { width: "85%", backgroundColor: "white" }]}>
            <Text style={{ fontSize: 22, fontWeight: "bold", textAlign: "center", marginBottom: 10 }}>
              تعديل الدفعة
            </Text>

            <TextInput
              value={editPaymentAmount}
              onChangeText={setEditPaymentAmount}
              keyboardType="numeric"
              placeholder="المبلغ"
              style={{
                borderWidth: 1,
                borderColor: "#ccc",
                borderRadius: 8,
                padding: 10,
                marginBottom: 10,
              }}
            />

            <TouchableOpacity onPress={() => setShowDatePicker(true)}>
              <Text style={{ marginVertical: 10, textAlign: "center" }}>
                {editPaymentDate
                  ? new Date(editPaymentDate).toLocaleDateString("ar-EG")
                  : "اختر تاريخ الدفع"}
              </Text>
            </TouchableOpacity>

            {showDatePicker && (
              <DateTimePicker
                value={new Date(editPaymentDate || new Date())}
                mode="date"
                display="default"
                onChange={(e, selected) => {
                  setShowDatePicker(false);
                  if (selected) {
                    setEditPaymentDate(selected.toISOString());
                  }
                }}
              />
            )}

            <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 20 }}>
              <TouchableOpacity
                style={[styles.button, { flex: 1, marginRight: 5 }]}
                onPress={() => runWithLoading("جاري حفظ تعديل الدفعة...", saveEditedPayment)}
              >
                <Text style={styles.buttonText}>حفظ</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.button, { flex: 1, marginLeft: 5, backgroundColor: "red" }]}
                onPress={() => setEditPaymentModalVisible(false)}
              >
                <Text style={styles.buttonText}>إلغاء</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal> */}
      <Modal
        visible={editPaymentModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setEditPaymentModalVisible(false)}
      >
        <View
          style={{
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            backgroundColor: "rgba(0,0,0,0.5)",
          }}
        >
          <View
            style={{
              backgroundColor: "white",
              padding: 20,
              borderRadius: 10,
              width: "80%",
            }}
          >
            <Text
              style={{
                fontWeight: "bold",
                fontSize: 18,
                textAlign: "center",
                marginBottom: 10,
              }}
            >
              تعديل الدفعة
            </Text>

            {/* مبلغ الدفع */}
            <TextInput
              placeholder="المبلغ المدفوع"
              value={editPaymentAmount}
              onChangeText={(text) => {
                const cleaned = text.replace(/[^0-9.]/g, "");
                const num = Number(cleaned);

                if (!isNaN(num)) {
                  if (
                    num >
                    selectedInvoice!.remaining +
                    Number(editPayment?.amount || 0)
                  ) {
                    // نسمح للمستخدم يعدل حتى إجمالي المتبقي + المبلغ الأصلي
                    Alert.alert(
                      "تنبيه",
                      `المبلغ لا يمكن أن يتجاوز ${selectedInvoice!.remaining +
                      Number(editPayment?.amount || 0)
                      } جنيه`,
                    );
                    setEditPaymentAmount(
                      (
                        selectedInvoice!.remaining +
                        Number(editPayment?.amount || 0)
                      ).toString(),
                    );
                  } else {
                    setEditPaymentAmount(cleaned);
                  }
                } else {
                  setEditPaymentAmount("");
                }
              }}
              keyboardType="numeric"
              style={{
                borderWidth: 1,
                borderColor: "#ccc",
                padding: 10,
                marginBottom: 10,
                borderRadius: 5,
              }}
            />

            {/* طريقة الدفع */}
            <Text style={{ fontWeight: "bold" }}>اختر طريقة الدفع:</Text>
            <Picker
              selectedValue={editPaymentMethod}
              onValueChange={(value) =>
                setEditPaymentMethod(value as PaymentMethod)
              }
            >
              <Picker.Item label="بريد" value="بريد" />
              <Picker.Item label="بنك" value="بنك" />
              <Picker.Item label="نقدا" value="نقدا" />
              <Picker.Item label="فودافون كاش" value="فودافون كاش" />
              <Picker.Item label="أورانج كاش" value="أورانج كاش" />
              <Picker.Item label="اتصالات كاش" value="اتصالات كاش" />
              <Picker.Item label="خصم" value="خصم" />
            </Picker>

            {/* اختيار التاريخ */}
            <Text style={{ fontWeight: "bold" }}>
              أضغط علي التاريخ لاختيار تاريخ الدفع:
            </Text>
            <TouchableOpacity onPress={() => setShowEditDatePicker(true)}>
              <Text style={{ marginVertical: 10 }}>
                {editPaymentDate
                  ? new Date(editPaymentDate).toLocaleDateString("ar-EG")
                  : "اختر تاريخ الدفع"}
              </Text>
            </TouchableOpacity>

            {showEditDatePicker && (
              <DateTimePicker
                value={new Date(editPaymentDate)}
                mode="date"
                display="default"
                onChange={(event, date) => {
                  if (date) setEditPaymentDate(date.toISOString());
                  setShowEditDatePicker(false);
                }}
              />
            )}

            {/* الأزرار */}
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                marginTop: 20,
              }}
            >
              <TouchableOpacity
                style={[styles.button, { flex: 1, marginRight: 5 }]}
                onPress={() => runWithLoading("جاري تحديث الدفعة...", async () => {
                  if (!editPayment || !selectedInvoice) return;

                  const updatedFields = {
                    method: editPaymentMethod,
                    amount: parseFloat(editPaymentAmount),
                    date: editPaymentDate,
                  };

                  await editPaymentInInvoice(
                    clientId!,
                    selectedInvoice.id,
                    editPayment.id,
                    updatedFields,
                  );

                  setEditPaymentModalVisible(false);
                })}
              >
                <Text style={styles.buttonText}>حفظ</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.button,
                  { flex: 1, marginLeft: 5, backgroundColor: "red" },
                ]}
                onPress={() => setEditPaymentModalVisible(false)}
              >
                <Text style={styles.buttonText}>إلغاء</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        visible={returnModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setReturnModalVisible(false)}
      >
        <View style={{ flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: "rgba(0,0,0,0.5)" }}>
          <View style={{ backgroundColor: "white", padding: 20, borderRadius: 10, width: "80%" }}>
            <Text style={{ fontWeight: "bold", fontSize: 18, textAlign: "center", marginBottom: 10 }}>
              إضافة مرتجع
            </Text>

            <TextInput
              placeholder="مبلغ المرتجع"
              value={returnAmount}
              onChangeText={(text) => {
                const cleaned = arabicToEnglishNumbers(text).replace(/[^0-9.]/g, "");
                const num = Number(cleaned);
                if (!isNaN(num) && selectedInvoice) {
                  if (num > selectedInvoice.remaining) {
                    setReturnAmount(selectedInvoice.remaining.toString());
                    Alert.alert("تنبيه", `المرتجع لا يمكن أن يتجاوز ${selectedInvoice.remaining} جنيه`);
                  } else {
                    setReturnAmount(cleaned);
                  }
                } else {
                  setReturnAmount(cleaned);
                }
              }}
              keyboardType="numeric"
              style={{ borderWidth: 1, borderColor: "#ccc", padding: 10, marginBottom: 10, borderRadius: 5 }}
            />

            <TextInput
              placeholder="سبب المرتجع"
              value={returnReason}
              onChangeText={setReturnReason}
              multiline
              style={{ borderWidth: 1, borderColor: "#ccc", padding: 10, marginBottom: 10, borderRadius: 5, minHeight: 60, textAlignVertical: "top" }}
            />

            <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 10 }}>
              <TouchableOpacity style={[styles.button, { flex: 1, marginRight: 5 }]} onPress={() => runWithLoading("جاري حفظ المرتجع...", addReturnToInvoice)}>
                <Text style={styles.buttonText}>حفظ</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.button, { flex: 1, marginLeft: 5, backgroundColor: "red" }]}
                onPress={() => {
                  setReturnModalVisible(false);
                  setReturnAmount("");
                  setReturnReason("");
                }}
              >
                <Text style={styles.buttonText}>إلغاء</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );

}
