# Preuve du chiffrement en transit

- **Cible** : `aclp1kbuh5qel-ats.iot.eu-west-1.amazonaws.com` (AWS IoT Core, eu-west-1)
- **Date** : 15/12/2026, vers 12:16 UTC
- **Outils** : OpenSSL 4.1.0, Bash (`/dev/tcp`), depuis un poste Windows (Git Bash)

## Synthèse

| Port | Usage | Résultat |
|---|---|---|
| 1883 | MQTT en clair | ❌ aucune réponse (délai de 10 s dépassé) : **aucun MQTT en clair possible** |
| 80 | HTTP en clair | ❌ aucune réponse |
| 8883 | MQTT sur TLS (ESP32) | ✅ TLS 1.3, `TLS_AES_128_GCM_SHA256`, X25519, **certificat client demandé** |
| 443 | MQTT sur TLS avec ALPN `x-amzn-mqtt-ca`, ou WSS (application) | ✅ TLS 1.3, `TLS_AES_128_GCM_SHA256`, ALPN `x-amzn-mqtt-ca` négocié |

La chaîne de certificats du serveur est vérifiée jusqu'à **Amazon Root CA 1**, avec
l'empreinte SHA-256 `8E:CD:E6:88:4F:3D:87:B1:12:5B:A3:1A:C3:FC:B1:3D:70:16:DE:7F:57:CC:90:4F:E1:CB:97:C6:AE:98:19:6E`.
C'est la racine embarquée dans le firmware (`AWS_ROOT_CA`).

## 1. MQTT en clair (1883) : impossible

```bash
$ timeout 10 bash -c "exec 3<>/dev/tcp/aclp1kbuh5qel-ats.iot.eu-west-1.amazonaws.com/1883"; echo "exit=$?"
exit=124        # 124 = délai dépassé : aucun service n'écoute

$ timeout 15 bash -c "exec 3<>/dev/tcp/aclp1kbuh5qel-ats.iot.eu-west-1.amazonaws.com/80"; echo "exit=$?"
exit=124

# Témoin : le même test sur 8883 ouvre bien la connexion TCP
$ timeout 15 bash -c "exec 3<>/dev/tcp/aclp1kbuh5qel-ats.iot.eu-west-1.amazonaws.com/8883 && echo OUVERT"
OUVERT
```

AWS IoT Core n'expose aucun port en clair : un client mal configuré, sans TLS, ne peut
pas se connecter.

## 2. Négociation TLS sur 8883

```bash
$ openssl s_client -connect aclp1kbuh5qel-ats.iot.eu-west-1.amazonaws.com:8883 \
    -servername aclp1kbuh5qel-ats.iot.eu-west-1.amazonaws.com -alpn x-amzn-mqtt-ca -showcerts
 0 s:CN=*.iot.eu-west-1.amazonaws.com
   i:C=US, O=Amazon, CN=Amazon RSA 2048 M04
 1 s:C=US, O=Amazon, CN=Amazon RSA 2048 M04
   i:C=US, O=Amazon, CN=Amazon Root CA 1
 2 s:C=US, O=Amazon, CN=Amazon Root CA 1
   i:C=US, ST=Arizona, L=Scottsdale, O=Starfield Technologies, Inc., CN=Starfield Services Root Certificate Authority - G2
Peer signature type: rsa_pss_rsae_sha256
New, TLSv1.3, Cipher is TLS_AES_128_GCM_SHA256
Protocol: TLSv1.3
No ALPN negotiated
Verify return code: 0 (ok)
```

Vérification explicite avec la seule racine Amazon Root CA 1 :

```bash
$ openssl s_client -connect <endpoint>:8883 -servername <endpoint> \
    -CAfile AmazonRootCA1.pem -partial_chain -verify_return_error
depth=2 C=US, O=Amazon, CN=Amazon Root CA 1
depth=1 C=US, O=Amazon, CN=Amazon RSA 2048 M04
depth=0 CN=*.iot.eu-west-1.amazonaws.com
Verify return code: 0 (ok)
```

**Authentification mutuelle.** En TLS 1.2, le serveur envoie un `CertificateRequest`,
c'est-à-dire qu'il exige un certificat client :

```bash
$ openssl s_client -connect <endpoint>:8883 -servername <endpoint> -tls1_2
New, TLSv1.2, Cipher is ECDHE-RSA-AES128-GCM-SHA256
Client Certificate Types: RSA sign, DSA sign, ECDSA sign
Requested Signature Algorithms: rsa_pss_pss_sha256:...:ecdsa_secp256r1_sha256:...
Peer Temp Key: X25519, 253 bits
```

Sans certificat valide, la connexion MQTT est refusée : voir le cas c dans
[../pentest/RESULTATS.md](../pentest/RESULTATS.md).

## 3. Négociation TLS sur 443 (ALPN)

```bash
$ openssl s_client -connect aclp1kbuh5qel-ats.iot.eu-west-1.amazonaws.com:443 \
    -servername aclp1kbuh5qel-ats.iot.eu-west-1.amazonaws.com -alpn x-amzn-mqtt-ca -showcerts
 0 s:CN=*.iot.eu-west-1.amazonaws.com
   i:C=US, O=Amazon, CN=Amazon RSA 2048 M04
 1 s:C=US, O=Amazon, CN=Amazon RSA 2048 M04
   i:C=US, O=Amazon, CN=Amazon Root CA 1
 2 s:C=US, O=Amazon, CN=Amazon Root CA 1
   i:C=US, ST=Arizona, L=Scottsdale, O=Starfield Technologies, Inc., CN=Starfield Services Root Certificate Authority - G2
Peer signature type: rsa_pss_rsae_sha256
New, TLSv1.3, Cipher is TLS_AES_128_GCM_SHA256
Protocol: TLSv1.3
ALPN protocol: x-amzn-mqtt-ca
Verify return code: 0 (ok)
```

Le port 443 sert aussi à l'application mobile, en MQTT sur WebSocket (`wss://…/mqtt`)
signé SigV4 : même terminaison TLS, même chaîne.

## Limites de la mesure

- **TLS 1.0 et 1.1** : le test n'est **pas concluant**. OpenSSL 4.1 refuse lui-même ces
  versions (`no protocols available`) avant de contacter le serveur. D'après la
  documentation AWS, la politique de sécurité par défaut d'IoT Core exige TLS 1.2 au
  minimum, mais cela n'est pas mesuré ici.
- La mesure est faite depuis un poste et non depuis l'ESP32 Wokwi. Le firmware utilise
  le même endpoint, le même port 8883 et la même racine (`WiFiClientSecure` avec
  `setCACert`, `setCertificate` et `setPrivateKey`).
