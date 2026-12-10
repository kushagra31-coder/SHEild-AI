import React, { useState, useEffect } from "react";
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Linking,
  Share,
  Platform,
  ScrollView,
} from "react-native";
import {
  emergencyContactsService,
  EmergencyContact,
  buildSOSBroadcastMessage,
  sendWhatsAppToPhone,
  sendSMSToPhones,
} from "../services/emergency-contacts";

interface LiveShareModalProps {
  visible: boolean;
  onClose: () => void;
  latitude: number;
  longitude: number;
  incidentId?: string;
  isSosActive?: boolean;
}

export const LiveShareModal: React.FC<LiveShareModalProps> = ({
  visible,
  onClose,
  latitude,
  longitude,
  incidentId,
  isSosActive = false,
}) => {
  const [copied, setCopied] = useState(false);
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const liveUrl = `https://sheild.ai/track/${incidentId || "live-safe"}`;

  useEffect(() => {
    if (visible) {
      emergencyContactsService.getContacts().then(setContacts);
    }
  }, [visible]);

  const shareText = buildSOSBroadcastMessage({
    latitude,
    longitude,
    incidentId,
    isSosActive,
  });

  const handleWhatsAppContact = async (contact: EmergencyContact) => {
    await sendWhatsAppToPhone(contact.phone, shareText);
  };

  const handleWhatsAppPicker = async () => {
    const url = `whatsapp://send?text=${encodeURIComponent(shareText)}`;
    try {
      await Linking.openURL(url);
    } catch {
      try {
        await Linking.openURL(`https://wa.me/?text=${encodeURIComponent(shareText)}`);
      } catch {
        await Share.share({ message: shareText });
      }
    }
  };

  const handleSMSAll = async () => {
    const phones = contacts.map((c) => c.phone);
    await sendSMSToPhones(phones, shareText);
  };

  const handleSMSContact = async (contact: EmergencyContact) => {
    await sendSMSToPhones([contact.phone], shareText);
  };

  const handleCopy = async () => {
    setCopied(true);
    if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(liveUrl);
    } else {
      await Share.share({ message: shareText });
    }
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <Modal visible={visible} animationType="fade" transparent={true}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={styles.headerLeft}>
              <Text style={styles.shieldIcon}>📡</Text>
              <View>
                <Text style={styles.title}>
                  {isSosActive ? "🚨 SOS WhatsApp & SMS Alert" : "Live Guardian Sharing"}
                </Text>
                <Text style={styles.sub}>Direct WhatsApp & SMS to Real Contacts</Text>
              </View>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={{ maxHeight: 480 }} showsVerticalScrollIndicator={false}>
            {/* Link Box */}
            <View style={styles.linkBox}>
              <Text style={styles.linkLabel}>PROTECTED LIVE LINK</Text>
              <Text style={styles.linkText} numberOfLines={1}>
                {liveUrl}
              </Text>
              <TouchableOpacity onPress={handleCopy} style={styles.copyBtn}>
                <Text style={styles.copyBtnText}>{copied ? "✓ Copied" : "Copy / Share Link"}</Text>
              </TouchableOpacity>
            </View>

            {/* Real-time stats */}
            <View style={styles.statsRow}>
              <View style={styles.statItem}>
                <Text style={styles.statLabel}>LATITUDE</Text>
                <Text style={styles.statVal}>{latitude.toFixed(4)}°N</Text>
              </View>
              <View style={styles.statItem}>
                <Text style={styles.statLabel}>LONGITUDE</Text>
                <Text style={styles.statVal}>{longitude.toFixed(4)}°E</Text>
              </View>
              <View style={styles.statItem}>
                <Text style={styles.statLabel}>CONTACTS</Text>
                <Text style={[styles.statVal, { color: "#34d399" }]}>{contacts.length} Ready</Text>
              </View>
            </View>

            {/* Fast Broadcast Buttons */}
            <Text style={styles.actionsHeader}>INSTANT BROADCAST TO SAVED CONTACTS</Text>
            <View style={styles.btnRow}>
              <TouchableOpacity onPress={handleSMSAll} style={[styles.shareBtn, styles.smsBtn]}>
                <Text style={styles.btnIcon}>✉️</Text>
                <Text style={styles.shareBtnText}>SMS All ({contacts.length})</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={contacts[0] ? () => handleWhatsAppContact(contacts[0]) : handleWhatsAppPicker}
                style={[styles.shareBtn, styles.whatsappBtn]}
              >
                <Text style={styles.btnIcon}>💬</Text>
                <Text style={styles.shareBtnText} numberOfLines={1}>
                  {contacts[0] ? `WA: ${contacts[0].name}` : "WhatsApp"}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => Share.share({ message: shareText })}
                style={[styles.shareBtn, styles.moreBtn]}
              >
                <Text style={styles.btnIcon}>🔗</Text>
                <Text style={styles.shareBtnText}>Share</Text>
              </TouchableOpacity>
            </View>

            {/* Real Saved Emergency Contacts with 1-Tap WhatsApp & SMS */}
            <View style={styles.guardianStatusBox}>
              <View style={styles.guardianBoxHeader}>
                <Text style={styles.guardianStatusTitle}>Trusted Contacts (Direct Send)</Text>
                <TouchableOpacity onPress={handleWhatsAppPicker}>
                  <Text style={styles.waAnyText}>WhatsApp Picker ↗</Text>
                </TouchableOpacity>
              </View>

              {contacts.length === 0 ? (
                <Text style={styles.emptyContactText}>
                  No contacts saved. Add your number & guardians in the Guardians tab.
                </Text>
              ) : (
                contacts.map((c) => (
                  <View key={c.id} style={styles.guardianRow}>
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={styles.guardianName}>
                        {c.name} {c.isSelf ? "(You)" : ""}
                      </Text>
                      <Text style={styles.guardianPhone}>
                        {c.phone} • {c.relation}
                      </Text>
                    </View>
                    <View style={styles.rowActions}>
                      <TouchableOpacity
                        onPress={() => handleWhatsAppContact(c)}
                        style={styles.miniWaBtn}
                      >
                        <Text style={styles.miniBtnText}>💬 WA</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleSMSContact(c)}
                        style={styles.miniSmsBtn}
                      >
                        <Text style={styles.miniBtnText}>✉️ SMS</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(3, 7, 18, 0.8)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  card: {
    width: "100%",
    maxWidth: 390,
    backgroundColor: "#0d1527",
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: "#1e3a8a",
    padding: 20,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
  },
  shieldIcon: {
    fontSize: 26,
  },
  title: {
    color: "#FFFFFF",
    fontSize: 17,
    fontWeight: "900",
  },
  sub: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "700",
  },
  closeBtn: {
    padding: 6,
  },
  closeText: {
    color: "#94a3b8",
    fontSize: 18,
    fontWeight: "700",
  },
  linkBox: {
    backgroundColor: "#080d1a",
    borderWidth: 1,
    borderColor: "#1e293b",
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
  },
  linkLabel: {
    color: "#ec4899",
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  linkText: {
    color: "#f8fafc",
    fontSize: 13,
    marginBottom: 10,
  },
  copyBtn: {
    alignSelf: "flex-start",
    backgroundColor: "#1e293b",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  copyBtnText: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "800",
  },
  statsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    backgroundColor: "#090e1d",
    padding: 12,
    borderRadius: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  statItem: {
    alignItems: "center",
  },
  statLabel: {
    color: "#64748b",
    fontSize: 10,
    fontWeight: "800",
  },
  statVal: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "800",
    marginTop: 2,
  },
  actionsHeader: {
    color: "#94a3b8",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.5,
    marginBottom: 10,
  },
  btnRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 16,
  },
  shareBtn: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  whatsappBtn: {
    backgroundColor: "#15803d",
  },
  smsBtn: {
    backgroundColor: "#0369a1",
  },
  moreBtn: {
    backgroundColor: "#475569",
  },
  btnIcon: {
    fontSize: 16,
    marginBottom: 2,
  },
  shareBtnText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
  },
  guardianStatusBox: {
    backgroundColor: "#090e1d",
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  guardianBoxHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  guardianStatusTitle: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "800",
  },
  waAnyText: {
    color: "#34d399",
    fontSize: 11,
    fontWeight: "700",
  },
  emptyContactText: {
    color: "#64748b",
    fontSize: 12,
    paddingVertical: 6,
  },
  guardianRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: "#1e293b",
  },
  guardianName: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  guardianPhone: {
    color: "#94a3b8",
    fontSize: 11,
    marginTop: 2,
  },
  rowActions: {
    flexDirection: "row",
    gap: 6,
  },
  miniWaBtn: {
    backgroundColor: "#15803d",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  miniSmsBtn: {
    backgroundColor: "#0369a1",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  miniBtnText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
  },
});
