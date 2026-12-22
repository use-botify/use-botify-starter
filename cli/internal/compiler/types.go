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
