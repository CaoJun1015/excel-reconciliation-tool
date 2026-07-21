import { useState } from 'react'

// 简单的对账工具前端，后期会完全重写
function App() {
  const [fileA, setFileA] = useState<File | null>(null)
  const [fileB, setFileB] = useState<File | null>(null)
  const [fileAInfo, setFileAInfo] = useState<any>(null)
  const [fileBInfo, setFileBInfo] = useState<any>(null)
  const [primaryKey, setPrimaryKey] = useState('')
  const [amountThreshold, setAmountThreshold] = useState('0')
  const [taskId, setTaskId] = useState('')
  const [status, setStatus] = useState('')
  const [results, setResults] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // 上传文件
  const uploadFile = async (file: File, setInfo: (info: any) => void) => {
    const formData = new FormData()
    formData.append('file', file)
    const res = await fetch('/api/files/upload', { method: 'POST', body: formData })
    if (!res.ok) throw new Error('上传失败')
    const data = await res.json()
    setInfo(data)
    return data
  }

  // 创建任务
  const createTask = async () => {
    if (!fileAInfo || !fileBInfo || !primaryKey) return
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/reconciliation/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileIdA: fileAInfo.fileId,
          fileIdB: fileBInfo.fileId,
          primaryKey,
          amountThreshold: parseFloat(amountThreshold),
        }),
      })
      if (!res.ok) throw new Error('创建任务失败')
      const data = await res.json()
      setTaskId(data.taskId)
      setStatus('pending')
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  // 执行对账
  const executeTask = async () => {
    if (!taskId) return
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`/api/reconciliation/${taskId}/execute`, { method: 'POST' })
      if (!res.ok) throw new Error('执行失败')
      const data = await res.json()
      setStatus(data.status)
      // 获取结果
      await fetchResults()
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  // 获取结果
  const fetchResults = async () => {
    if (!taskId) return
    const res = await fetch(`/api/reconciliation/${taskId}/results`)
    if (res.ok) {
      const data = await res.json()
      setResults(data)
      setStatus('completed')
    }
  }

  // 导出Excel
  const exportExcel = async () => {
    if (!taskId) return
    window.open(`/api/reconciliation/${taskId}/export`)
  }

  // 公共列名
  const commonColumns = fileAInfo && fileBInfo
    ? fileAInfo.columns.filter((c: string) => fileBInfo.columns.includes(c))
    : []

  return (
    <div className="min-h-screen bg-gray-100 p-8">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-3xl font-bold mb-8 text-center">Excel 对账工具</h1>

        {error && (
          <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded mb-4">
            {error}
          </div>
        )}

        {/* 第一步：上传文件 */}
        <div className="bg-white rounded-lg shadow p-6 mb-6">
          <h2 className="text-xl font-semibold mb-4">1. 上传文件</h2>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-2">文件A</label>
              <input
                type="file"
                accept=".xlsx,.csv"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (f) {
                    setFileA(f)
                    try { await uploadFile(f, setFileAInfo) } catch { setError('文件A上传失败') }
                  }
                }}
                className="w-full border rounded p-2"
              />
              {fileAInfo && (
                <p className="text-sm text-green-600 mt-1">
                  ✓ {fileAInfo.filename} ({fileAInfo.rowCount}行, 列: {fileAInfo.columns.join(', ')})
                </p>
              )}
            </div>
            <div>
              <label className="block text-sm font-medium mb-2">文件B</label>
              <input
                type="file"
                accept=".xlsx,.csv"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (f) {
                    setFileB(f)
                    try { await uploadFile(f, setFileBInfo) } catch { setError('文件B上传失败') }
                  }
                }}
                className="w-full border rounded p-2"
              />
              {fileBInfo && (
                <p className="text-sm text-green-600 mt-1">
                  ✓ {fileBInfo.filename} ({fileBInfo.rowCount}行, 列: {fileBInfo.columns.join(', ')})
                </p>
              )}
            </div>
          </div>
        </div>

        {/* 第二步：配置规则 */}
        <div className="bg-white rounded-lg shadow p-6 mb-6">
          <h2 className="text-xl font-semibold mb-4">2. 配置规则</h2>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-2">主键列</label>
              <select
                value={primaryKey}
                onChange={(e) => setPrimaryKey(e.target.value)}
                className="w-full border rounded p-2"
                disabled={commonColumns.length === 0}
              >
                <option value="">选择主键列</option>
                {commonColumns.map((col: string) => (
                  <option key={col} value={col}>{col}</option>
                ))}
              </select>
              {commonColumns.length > 0 && (
                <p className="text-sm text-gray-500 mt-1">共有列: {commonColumns.join(', ')}</p>
              )}
            </div>
            <div>
              <label className="block text-sm font-medium mb-2">金额误差阈值</label>
              <input
                type="number"
                value={amountThreshold}
                onChange={(e) => setAmountThreshold(e.target.value)}
                min="0"
                max="1"
                step="0.01"
                className="w-full border rounded p-2"
              />
            </div>
          </div>
          <button
            onClick={createTask}
            disabled={!fileAInfo || !fileBInfo || !primaryKey || loading}
            className="mt-4 bg-blue-500 text-white px-4 py-2 rounded disabled:bg-gray-300"
          >
            创建任务
          </button>
          {taskId && <p className="text-sm text-green-600 mt-2">✓ 任务已创建: {taskId}</p>}
        </div>

        {/* 第三步：执行对账 */}
        <div className="bg-white rounded-lg shadow p-6 mb-6">
          <h2 className="text-xl font-semibold mb-4">3. 执行对账</h2>
          <button
            onClick={executeTask}
            disabled={!taskId || loading}
            className="bg-green-500 text-white px-4 py-2 rounded disabled:bg-gray-300"
          >
            {loading ? '处理中...' : '开始对账'}
          </button>
          {status && <p className="text-sm mt-2">状态: {status}</p>}
        </div>

        {/* 第四步：查看结果 */}
        {results && (
          <div className="bg-white rounded-lg shadow p-6 mb-6">
            <h2 className="text-xl font-semibold mb-4">4. 对账结果</h2>
            <div className="grid grid-cols-3 gap-4 mb-4">
              <div className="bg-green-50 p-4 rounded">
                <p className="text-sm text-gray-500">匹配</p>
                <p className="text-2xl font-bold text-green-600">{results.matched?.length || 0}</p>
              </div>
              <div className="bg-yellow-50 p-4 rounded">
                <p className="text-sm text-gray-500">单边</p>
                <p className="text-2xl font-bold text-yellow-600">
                  {(results.singleSideA?.length || 0) + (results.singleSideB?.length || 0)}
                </p>
              </div>
              <div className="bg-red-50 p-4 rounded">
                <p className="text-sm text-gray-500">金额异常</p>
                <p className="text-2xl font-bold text-red-600">{results.amountMismatch?.length || 0}</p>
              </div>
            </div>
            <button
              onClick={exportExcel}
              className="bg-purple-500 text-white px-4 py-2 rounded"
            >
              导出Excel报告
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

export default App