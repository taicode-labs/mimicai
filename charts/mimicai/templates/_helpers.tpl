{{- define "mimicai.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "mimicai.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "mimicai.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "mimicai.selectorLabels" -}}
app.kubernetes.io/name: {{ include "mimicai.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: app
{{- end -}}

{{- define "mimicai.labels" -}}
helm.sh/chart: {{ include "mimicai.chart" . }}
{{ include "mimicai.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "mimicai.postgresqlSelectorLabels" -}}
app.kubernetes.io/name: {{ include "mimicai.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: postgresql
{{- end -}}

{{- define "mimicai.postgresqlLabels" -}}
helm.sh/chart: {{ include "mimicai.chart" . }}
{{ include "mimicai.postgresqlSelectorLabels" . }}
app.kubernetes.io/version: {{ .Values.postgresql.image.tag | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "mimicai.serviceAccountName" -}}
{{- if .Values.serviceAccount.create -}}
{{- default (include "mimicai.fullname" .) .Values.serviceAccount.name -}}
{{- else -}}
{{- default "default" .Values.serviceAccount.name -}}
{{- end -}}
{{- end -}}

{{- define "mimicai.secretName" -}}
{{- default (printf "%s-secrets" (include "mimicai.fullname" .)) .Values.secrets.existingSecret -}}
{{- end -}}

{{- define "mimicai.postgresqlServiceName" -}}
{{- printf "%s-postgresql" (include "mimicai.fullname" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "mimicai.stateClaimName" -}}
{{- default (printf "%s-state" (include "mimicai.fullname" .)) .Values.persistence.existingClaim -}}
{{- end -}}

{{- define "mimicai.urlEncode" -}}
{{- . | toString | urlquery | replace "+" "%20" -}}
{{- end -}}
