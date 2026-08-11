# Automatyczny provisioning STM32H753

Ten katalog definiuje docelowy model **AWS IoT Fleet Provisioning by claim**. Po
pierwszym uruchomieniu urządzenie samodzielnie:

1. łączy się przez mTLS certyfikatem bootstrap/claim,
2. prosi AWS IoT o nowy, unikalny certyfikat i klucz,
3. rejestruje `Thing` przez szablon `stm32h753-fleet-template`,
4. zapisuje poświadczenia atomowo w dwóch slotach Flash,
5. rozłącza sesję bootstrap i ponownie łączy się certyfikatem urządzenia,
6. uruchamia telemetrię, konfigurację, komendy i AWS Jobs.

Aplikacja nie przesyła sekretów i nie uczestniczy w bootstrapie. Dotychczasowa
obsługa tokenu pozostaje zgodnościowym narzędziem serwisowym, ale nie jest częścią
automatycznego first-boot flow.

## 1. Wdrożenie stosu

Poniższe polecenia wykonuje operator w swoim terminalu AWS. ARN zawiera wyłącznie
identyfikator certyfikatu; nigdy nie wklejaj tutaj klucza prywatnego ani PEM.

```bash
REGION=eu-north-1
STACK=stm32h753-fleet-provisioning
CLAIM_CERT_ARN='arn:aws:iot:eu-north-1:ACCOUNT_ID:cert/CERTIFICATE_ID'

aws cloudformation deploy \
  --region "$REGION" \
  --stack-name "$STACK" \
  --template-file infra/aws/fleet-provisioning/cloudformation.yaml \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides \
    ClaimCertificateArn="$CLAIM_CERT_ARN" \
    ProvisioningTemplateName=stm32h753-fleet-template \
    DeviceClientIdPrefix=stm32h753zi- \
    ConfigurationShadowName=config
```

`ConfigurationShadowName` musi odpowiadac wartosci
`AWS_IOT_CONFIG_SHADOW_NAME` aplikacji. Domyslna wartosc obu parametrow to
`config`.

Stos tworzy minimalną politykę claim, osobną politykę urządzeń, rolę rejestracji,
szablon Fleet Provisioning, szyfrowaną tabelę allowlist i pre-provisioning hook.

## 2. Dopuszczenie konkretnej płytki

Pełna automatyzacja urządzenia nie oznacza otwartej rejestracji dowolnego klienta.
Przed pierwszym bootem operator jednorazowo dopisuje sprzętowy UID i oczekiwaną
nazwę Thing do allowlisty:

```bash
TABLE=$(aws cloudformation describe-stacks \
  --region "$REGION" \
  --stack-name "$STACK" \
  --query 'Stacks[0].Outputs[?OutputKey==`AllowedDevicesTableName`].OutputValue' \
  --output text)

aws dynamodb put-item \
  --region "$REGION" \
  --table-name "$TABLE" \
  --item '{
    "hardwareUid":{"S":"001F00423438511136353232"},
    "thingName":{"S":"stm32h753zi-dev-01"},
    "enabled":{"BOOL":true}
  }' \
  --condition-expression 'attribute_not_exists(hardwareUid)'
```

UID nie jest sekretem, ale allowlista blokuje rejestrację nieznanych płytek.

Backend aplikacji używa tej samej tabeli podczas trwałego wycofania urządzenia.
Ustaw output stosu jako `AWS_IOT_ALLOWED_DEVICES_TABLE` i nadaj tożsamości IAM
backendu wyłącznie `dynamodb:UpdateItem` dla ARN tej tabeli. Wycofanie najpierw
ustawia `enabled=false`, a dopiero potem dezaktywuje certyfikat urządzenia. Dzięki
temu skasowanie pamięci urządzenia nie umożliwia ponownego Fleet Provisioning.

## 3. Pierwszy boot i oczekiwane logi

Po flashowaniu nowego firmware'u powinny kolejno wystąpić:

```text
TLS BUILD: ... fleet_auto_v2
FLEET: credentialStore=EMPTY automatic=required
TLS: credential source=bootstrap claim certificate
MQTT: provisioning session ready
FLEET: CreateKeysAndCertificate requested
FLEET: unique certificate verified and staged
FLEET: RegisterThing requested
FLEET: PROVISIONED thing=stm32h753zi-dev-01 reconnect=unique_credentials
TLS: credential source=unique fleet certificate
MQTT: CONNECT OK
```

Po drugim restarcie urządzenie ma od razu użyć `unique fleet certificate` i nie
może ponownie wywołać `CreateKeysAndCertificate`.

## 4. Kryteria testu

- przerwanie zasilania po zapisie `PENDING_REGISTRATION` wznawia `RegisterThing`,
- brak odpowiedzi AWS kończy się timeoutem i maksymalnie pięcioma próbami,
- błędny/nieznany UID jest odrzucany przez hook,
- certyfikat i klucz zwrócone przez AWS muszą tworzyć poprawną parę,
- po sukcesie status urządzenia zawiera `mode=AUTO_FLEET` oraz
  `credentialState=PROVISIONED`,
- normalna polityka urządzenia pozwala tylko na jego tematy, Named Shadow `config`
  i AWS Jobs.

## Ograniczenie sprzętowe

Unikalny klucz jest zapisany w wewnętrznym Flash z CRC i atomowym dual-slotem,
ale bez sprzętowego szyfrowania. Dla produktu należy dodatkowo włączyć RDP/PCROP
lub użyć secure elementu. Claim policy nie zastępuje ochrony fizycznej wspólnego
klucza bootstrap; po walidacji trzeba odłączyć od claim certificate każdą dawną,
szeroką politykę testową.
