package k8s

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

type ResourceSummary struct {
	Namespace   string           `json:"namespace"`
	Services    []ServiceInfo    `json:"services"`
	Deployments []DeploymentInfo `json:"deployments"`
	HPAs        []HPAInfo        `json:"hpas"`
	Events      []EventInfo      `json:"events"`
}

type ServiceInfo struct {
	Name      string `json:"name"`
	ClusterIP string `json:"cluster_ip"`
	Ports     []int  `json:"ports"`
}

type DeploymentInfo struct {
	Name        string `json:"name"`
	Replicas    int    `json:"replicas"`
	Ready       int    `json:"ready"`
	CPURequest  string `json:"cpu_request"`
	CPULimit    string `json:"cpu_limit"`
	MemRequest  string `json:"mem_request"`
	MemLimit    string `json:"mem_limit"`
}

type HPAInfo struct {
	Name            string `json:"name"`
	TargetRef       string `json:"target_ref"`
	MinReplicas     int    `json:"min_replicas"`
	MaxReplicas     int    `json:"max_replicas"`
	CurrentReplicas int    `json:"current_replicas"`
	DesiredReplicas int    `json:"desired_replicas"`
	TargetCPUPct    int    `json:"target_cpu_pct"`
}

type EventInfo struct {
	Timestamp string `json:"timestamp"`
	Kind      string `json:"kind"`
	Object    string `json:"object"`
	Message   string `json:"message"`
}

// Client is a minimal read-only Kubernetes REST client supporting both
// in-cluster ServiceAccount auth and raw kubeconfig YAML.
type Client struct {
	baseURL    string
	bearer     string
	httpClient *http.Client
}

func NewInClusterClient() (*Client, error) {
	tokenBytes, err := os.ReadFile("/var/run/secrets/kubernetes.io/serviceaccount/token")
	if err != nil {
		return nil, fmt.Errorf("in-cluster token not found: %w", err)
	}
	caBytes, err := os.ReadFile("/var/run/secrets/kubernetes.io/serviceaccount/ca.crt")
	if err != nil {
		return nil, fmt.Errorf("in-cluster ca.crt not found: %w", err)
	}
	host := os.Getenv("KUBERNETES_SERVICE_HOST")
	port := os.Getenv("KUBERNETES_SERVICE_PORT")
	if host == "" || port == "" {
		return nil, fmt.Errorf("kubernetes service env vars not set")
	}
	pool := x509.NewCertPool()
	pool.AppendCertsFromPEM(caBytes)
	return &Client{
		baseURL: "https://" + host + ":" + port,
		bearer:  strings.TrimSpace(string(tokenBytes)),
		httpClient: &http.Client{
			Timeout:   10 * time.Second,
			Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool}},
		},
	}, nil
}

type kubeconfigDoc struct {
	CurrentContext string `yaml:"current-context"`
	Clusters       []struct {
		Name    string `yaml:"name"`
		Cluster struct {
			Server                   string `yaml:"server"`
			CertificateAuthorityData string `yaml:"certificate-authority-data"`
			InsecureSkipTLSVerify    bool   `yaml:"insecure-skip-tls-verify"`
		} `yaml:"cluster"`
	} `yaml:"clusters"`
	Contexts []struct {
		Name    string `yaml:"name"`
		Context struct {
			Cluster string `yaml:"cluster"`
			User    string `yaml:"user"`
		} `yaml:"context"`
	} `yaml:"contexts"`
	Users []struct {
		Name string `yaml:"name"`
		User struct {
			Token                 string `yaml:"token"`
			ClientCertificateData string `yaml:"client-certificate-data"`
			ClientKeyData         string `yaml:"client-key-data"`
		} `yaml:"user"`
	} `yaml:"users"`
}

func NewFromKubeconfig(rawYAML string) (*Client, error) {
	var kc kubeconfigDoc
	if err := yaml.Unmarshal([]byte(rawYAML), &kc); err != nil {
		return nil, fmt.Errorf("invalid kubeconfig YAML: %w", err)
	}
	var cName, uName string
	for _, cx := range kc.Contexts {
		if cx.Name == kc.CurrentContext || (kc.CurrentContext == "" && cName == "") {
			cName = cx.Context.Cluster
			uName = cx.Context.User
			break
		}
	}
	var server, caB64 string
	skipTLS := false
	for _, cl := range kc.Clusters {
		if cl.Name == cName {
			server = strings.TrimRight(cl.Cluster.Server, "/")
			caB64 = cl.Cluster.CertificateAuthorityData
			skipTLS = cl.Cluster.InsecureSkipTLSVerify
			break
		}
	}
	if server == "" {
		return nil, fmt.Errorf("kubeconfig cluster server not found")
	}
	tlsCfg := &tls.Config{InsecureSkipVerify: skipTLS}
	if caB64 != "" {
		if caPEM, err := base64.StdEncoding.DecodeString(caB64); err == nil {
			pool := x509.NewCertPool()
			pool.AppendCertsFromPEM(caPEM)
			tlsCfg.RootCAs = pool
		}
	}
	var token string
	for _, u := range kc.Users {
		if u.Name == uName {
			token = u.User.Token
			if u.User.ClientCertificateData != "" && u.User.ClientKeyData != "" {
				certPEM, e1 := base64.StdEncoding.DecodeString(u.User.ClientCertificateData)
				keyPEM, e2 := base64.StdEncoding.DecodeString(u.User.ClientKeyData)
				if e1 == nil && e2 == nil {
					if cert, err := tls.X509KeyPair(certPEM, keyPEM); err == nil {
						tlsCfg.Certificates = []tls.Certificate{cert}
					}
				}
			}
			break
		}
	}
	return &Client{
		baseURL: server,
		bearer:  token,
		httpClient: &http.Client{
			Timeout:   10 * time.Second,
			Transport: &http.Transport{TLSClientConfig: tlsCfg},
		},
	}, nil
}

func (c *Client) getJSON(ctx context.Context, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+path, nil)
	if err != nil {
		return err
	}
	if c.bearer != "" {
		req.Header.Set("Authorization", "Bearer "+c.bearer)
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("k8s API %s returned %d: %s", path, resp.StatusCode, string(body))
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func (c *Client) ListNamespaces(ctx context.Context) ([]string, error) {
	var res struct {
		Items []struct {
			Metadata struct {
				Name string `json:"name"`
			} `json:"metadata"`
		} `json:"items"`
	}
	if err := c.getJSON(ctx, "/api/v1/namespaces", &res); err != nil {
		return nil, err
	}
	out := make([]string, 0, len(res.Items))
	for _, it := range res.Items {
		out = append(out, it.Metadata.Name)
	}
	return out, nil
}

func (c *Client) DiscoverNamespace(ctx context.Context, ns string) (*ResourceSummary, error) {
	summary := &ResourceSummary{Namespace: ns}

	// Services
	var svcs struct {
		Items []struct {
			Metadata struct{ Name string `json:"name"` } `json:"metadata"`
			Spec     struct {
				ClusterIP string `json:"clusterIP"`
				Ports     []struct{ Port int `json:"port"` } `json:"ports"`
			} `json:"spec"`
		} `json:"items"`
	}
	if err := c.getJSON(ctx, "/api/v1/namespaces/"+ns+"/services", &svcs); err != nil {
		return nil, err
	}
	for _, it := range svcs.Items {
		var ports []int
		for _, p := range it.Spec.Ports {
			ports = append(ports, p.Port)
		}
		summary.Services = append(summary.Services, ServiceInfo{Name: it.Metadata.Name, ClusterIP: it.Spec.ClusterIP, Ports: ports})
	}

	// Deployments
	var deps struct {
		Items []struct {
			Metadata struct{ Name string `json:"name"` } `json:"metadata"`
			Spec     struct {
				Replicas int `json:"replicas"`
				Template struct {
					Spec struct {
						Containers []struct {
							Resources struct {
								Requests map[string]string `json:"requests"`
								Limits   map[string]string `json:"limits"`
							} `json:"resources"`
						} `json:"containers"`
					} `json:"spec"`
				} `json:"template"`
			} `json:"spec"`
			Status struct {
				ReadyReplicas int `json:"readyReplicas"`
			} `json:"status"`
		} `json:"items"`
	}
	if err := c.getJSON(ctx, "/apis/apps/v1/namespaces/"+ns+"/deployments", &deps); err == nil {
		for _, d := range deps.Items {
			info := DeploymentInfo{Name: d.Metadata.Name, Replicas: d.Spec.Replicas, Ready: d.Status.ReadyReplicas}
			if len(d.Spec.Template.Spec.Containers) > 0 {
				r := d.Spec.Template.Spec.Containers[0].Resources
				info.CPURequest = r.Requests["cpu"]
				info.MemRequest = r.Requests["memory"]
				info.CPULimit = r.Limits["cpu"]
				info.MemLimit = r.Limits["memory"]
			}
			summary.Deployments = append(summary.Deployments, info)
		}
	}

	// HPAs
	var hpas struct {
		Items []struct {
			Metadata struct{ Name string `json:"name"` } `json:"metadata"`
			Spec     struct {
				MinReplicas    int `json:"minReplicas"`
				MaxReplicas    int `json:"maxReplicas"`
				ScaleTargetRef struct{ Name string `json:"name"` } `json:"scaleTargetRef"`
			} `json:"spec"`
			Status struct {
				CurrentReplicas int `json:"currentReplicas"`
				DesiredReplicas int `json:"desiredReplicas"`
			} `json:"status"`
		} `json:"items"`
	}
	if err := c.getJSON(ctx, "/apis/autoscaling/v2/namespaces/"+ns+"/horizontalpodautoscalers", &hpas); err == nil {
		for _, h := range hpas.Items {
			summary.HPAs = append(summary.HPAs, HPAInfo{
				Name: h.Metadata.Name, TargetRef: h.Spec.ScaleTargetRef.Name,
				MinReplicas: h.Spec.MinReplicas, MaxReplicas: h.Spec.MaxReplicas,
				CurrentReplicas: h.Status.CurrentReplicas, DesiredReplicas: h.Status.DesiredReplicas,
			})
		}
	}

	// Warning/Scaling Events
	var evs struct {
		Items []struct {
			Type           string `json:"type"`
			Reason         string `json:"reason"`
			Message        string `json:"message"`
			LastTimestamp  string `json:"lastTimestamp"`
			InvolvedObject struct{ Name string `json:"name"` } `json:"involvedObject"`
		} `json:"items"`
	}
	if err := c.getJSON(ctx, "/api/v1/namespaces/"+ns+"/events?limit=30", &evs); err == nil {
		for _, e := range evs.Items {
			summary.Events = append(summary.Events, EventInfo{
				Timestamp: e.LastTimestamp, Kind: e.Reason, Object: e.InvolvedObject.Name, Message: e.Message,
			})
		}
	}
	return summary, nil
}
