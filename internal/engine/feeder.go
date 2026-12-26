package engine

import (
	"encoding/csv"
	"fmt"
	mrand "math/rand/v2"
	"strings"
	"sync"
	"sync/atomic"
)

type DatasetInfo struct {
	Name       string     `json:"name"`
	Mode       string     `json:"mode"` // "random" | "round_robin"
	Columns    []string   `json:"columns"`
	RowCount   int        `json:"row_count"`
	SampleRows []DataRow  `json:"sample_rows"`
}

type datasetEntry struct {
	info DatasetInfo
	rows []DataRow
	idx  atomic.Uint64
}

// DatasetRegistry holds uploaded CSV datasets in memory for fast zero-lock-contention feeding.
type DatasetRegistry struct {
	mu   sync.RWMutex
	sets map[string]*datasetEntry
}

func NewDatasetRegistry() *DatasetRegistry {
	return &DatasetRegistry{sets: make(map[string]*datasetEntry)}
}

func (r *DatasetRegistry) PutCSV(name, mode, rawCSV string) (DatasetInfo, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return DatasetInfo{}, fmt.Errorf("dataset name is required")
	}
	if mode != "round_robin" {
		mode = "random"
	}
	reader := csv.NewReader(strings.NewReader(strings.TrimSpace(rawCSV)))
	reader.FieldsPerRecord = -1
	records, err := reader.ReadAll()
	if err != nil {
		return DatasetInfo{}, fmt.Errorf("invalid CSV: %w", err)
	}
	if len(records) < 2 {
		return DatasetInfo{}, fmt.Errorf("CSV must have a header row and at least 1 data row")
	}

	cols := make([]string, len(records[0]))
	for i, c := range records[0] {
		cols[i] = strings.TrimSpace(strings.TrimPrefix(c, "\ufeff"))
	}

	rows := make([]DataRow, 0, len(records)-1)
	for _, rec := range records[1:] {
		if len(rec) == 0 {
			continue
		}
		row := make(DataRow, len(cols))
		nonEmpty := false
		for i, col := range cols {
			if col == "" {
				continue
			}
			val := ""
			if i < len(rec) {
				val = strings.TrimSpace(rec[i])
			}
			if val != "" {
				nonEmpty = true
			}
			row[col] = val
		}
		if nonEmpty {
			rows = append(rows, row)
		}
	}
	if len(rows) == 0 {
		return DatasetInfo{}, fmt.Errorf("no valid data rows found in CSV")
	}

	sampleN := 3
	if len(rows) < sampleN {
		sampleN = len(rows)
	}
	info := DatasetInfo{
		Name:       name,
		Mode:       mode,
		Columns:    cols,
		RowCount:   len(rows),
		SampleRows: append([]DataRow(nil), rows[:sampleN]...),
	}
	r.mu.Lock()
	r.sets[name] = &datasetEntry{info: info, rows: rows}
	r.mu.Unlock()
	return info, nil
}

func (r *DatasetRegistry) Delete(name string) {
	r.mu.Lock()
	delete(r.sets, name)
	r.mu.Unlock()
}

func (r *DatasetRegistry) List() []DatasetInfo {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]DatasetInfo, 0, len(r.sets))
	for _, e := range r.sets {
		out = append(out, e.info)
	}
	return out
}

func (r *DatasetRegistry) NextRow(name string) DataRow {
	if r == nil || name == "" {
		return nil
	}
	r.mu.RLock()
	e, ok := r.sets[name]
	r.mu.RUnlock()
	if !ok || len(e.rows) == 0 {
		return nil
	}
	if e.info.Mode == "round_robin" {
		i := e.idx.Add(1) - 1
		return e.rows[int(i%uint64(len(e.rows)))]
	}
	return e.rows[mrand.IntN(len(e.rows))]
}
