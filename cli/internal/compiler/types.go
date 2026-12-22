package compiler

type ManifestAssetEntry struct {
	AssetPath string `json:"assetPath"`
	FilePath  string `json:"filePath"`
	SHA256    string `json:"sha256"`
	Size      int64  `json:"size"`
}

type DiscoveredFiles struct {
	MainFile             string
	RootCommandFile      string
	RootCallbackFile     string
	FeatureCommandFiles  []string
	FeatureCallbackFiles []string
	FeatureSharedFiles   []string
	Assets               map[string]ManifestAssetEntry
}

type StaticCallbackButtonRef struct {
	Cbk           string
	HasStaticData bool
	StaticData    map[string]any
}

type CommandASTMetadata struct {
	Name          string
	Description   string
	HasDesc       bool
	Access        string
	HasAccess     bool
	SetInMenu     *bool // nil = omitted, otherwise true/false
	HasRun        bool
	StaticButtons []StaticCallbackButtonRef
}

type CallbackASTMetadata struct {
	Access        string
	HasAccess     bool
	HasSchema     bool
	HasRun        bool
	Actions       []string
	StaticButtons []StaticCallbackButtonRef
}

type SharedASTMetadata struct {
	Access     string
	HasAccess  bool
	HasResolve bool
}

type MainASTMetadata struct {
	Roles             []string
	HasOnAccessDenied bool
	HasOnError        bool
	HasOnShutdown     bool
}

const TelegramCallbackDataMaxBytes = 64

type ManifestCommandEntry struct {
	ID             string   `json:"id"`
	FilePath       string   `json:"filePath"`
	Command        string   `json:"command"`
	SubcommandPath []string `json:"subcommandPath"`
	IsRoot         bool     `json:"isRoot"`
	IsSubcommand   bool     `json:"isSubcommand"`
	Description    string   `json:"description,omitempty"`
	Access         string   `json:"access,omitempty"`
	SetInMenu      bool     `json:"setInMenu"`
	SharedChain    []string `json:"sharedChain"`
}

type ManifestCallbackEntry struct {
	ID          string   `json:"id"`
	ShortID     string   `json:"shortId"`
	Key         string   `json:"key"`
	FilePath    string   `json:"filePath"`
	Action      string   `json:"action,omitempty"`
	Access      string   `json:"access,omitempty"`
	HasSchema   bool     `json:"hasSchema"`
	SharedChain []string `json:"sharedChain"`
}

type BotifyManifest struct {
	Version          int                           `json:"version"`
	GeneratedAt      string                        `json:"generatedAt"`
	Roles            []string                      `json:"roles"`
	Commands         []ManifestCommandEntry        `json:"commands"`
	Callbacks        []ManifestCallbackEntry       `json:"callbacks"`
	CallbackShortIDs map[string]string             `json:"callbackShortIds"`
	Assets           map[string]ManifestAssetEntry `json:"assets"`
}

type SharedNode struct {
	FilePath string
	AST      SharedASTMetadata
}

type CompiledRouteGraph struct {
	MainFile    string
	MainAST     MainASTMetadata
	SharedNodes map[string]SharedNode
	SharedOrder []string
	Commands    []ManifestCommandEntry
	Callbacks   []ManifestCallbackEntry
	Manifest    BotifyManifest
}
